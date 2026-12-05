// The steps around an attempt: split a task that keeps failing, verify a split parent or a phase gate, and wait for
// the pipeline of a green commit. Each takes the engine wiring and nothing else. Ported from gen-harness steps.py.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { newResult, type RunRequest } from "./adapters/base.js"
import type { AttemptRunner } from "./attempts.js"
import { BacklogError, load, type Task, validate } from "./backlog.js"
import { parentFiles, type GateResult } from "./gates.js"
import { GitError } from "./git.js"
import { matches } from "./glob.js"
import { callModel, unreachable } from "./modelcall.js"
import { safeDump } from "./pyyaml.js"
import type { Engine } from "./runtime.js"
import { overlayChildren, validateProposal } from "./splitting.js"
import { BLOCKED, CI_PENDING, DONE, RUNNING, SPLIT } from "./state.js"
import { make, type Workspace } from "./workspace.js"
import { isMapping, parseYaml11 } from "./yaml.js"

type Block = (task: Task, ws: Workspace | undefined, checkpoint: string, reason: string) => Promise<void>

export class SplitStep {
  constructor(
    readonly eng: Engine,
    readonly attempts: AttemptRunner,
    readonly block: Block,
  ) {}

  async run(task: Task, checkpoint: string, failure: string) {
    const eng = this.eng
    const proposalRel = `${eng.cfg.proposals_dir}/${task.id}.yaml`
    const splitTask: Task = { ...task, paths: [proposalRel], gates: ["scope"], locked: [] }
    const runDir = eng.runDir(task.id, "split")
    const extras = { failure, verify: "" }
    const contract = eng.ctx.build("split", splitTask, extras)
    mkdirSync(runDir, { recursive: true })
    const ws = make(eng.root, eng.git, eng.cfg, `${task.id}-split`)
    let problems: string[]
    try {
      ws.open(checkpoint)
      const req: RunRequest = {
        taskId: task.id,
        workdir: ws.path,
        runDir,
        contractPath: eng.ctx.writeContract(runDir, contract, splitTask, extras),
        contractText: contract,
        identityPath: eng.identityPath,
        identityText: eng.identityText,
        scopeFile: eng.recorder.scope(runDir, splitTask),
        maxTurns: 20,
        model: eng.modelFor(task),
      }
      const result = await callModel(this.attempts.caller(), req, task.id)
      const gone = unreachable(result, eng.dryRun)
      const proposal = path.join(ws.path, proposalRel)
      problems = gone ? [gone] : await validateProposal(task, proposal, eng.cfg)
      if (problems.length === 0) problems = await this.adopt(task, proposal, proposalRel)
    } finally {
      ws.close()
    }
    if (problems.length > 0) return this.block(task, undefined, checkpoint, `split proposal rejected:\n${problems.join("\n")}`)
    // Only the two files the split wrote are committed, never whatever else lies in the main checkout.
    const commit = eng.git.commitPaths(`${eng.prefix()}[${task.id}] split into subtasks`, [String(eng.cfg.overlay), proposalRel])
    eng.state.set(task.id, { status: SPLIT, commit })
    eng.state.log("task_split", task.id, { commit })
    console.log(`[SPLIT] ${task.id}`)
  }

  /**
   * Writes the overlay and the proposal into the main checkout, validates the merged backlog with the normal rules,
   * and undoes everything when it does not hold.
   */
  private async adopt(task: Task, proposal: string, proposalRel: string) {
    const eng = this.eng
    const overlay = path.join(eng.root, String(eng.cfg.overlay))
    const before = existsSync(overlay) ? readFileSync(overlay, "utf8") : undefined
    const loaded = before ? parseYaml11(before) : undefined
    const data = isMapping(loaded) ? loaded : { tasks: [] }
    data.tasks = [...(Array.isArray(data.tasks) ? data.tasks : []), ...(await overlayChildren(task, proposal))]
    const dest = path.join(eng.root, proposalRel)
    mkdirSync(path.dirname(dest), { recursive: true })
    mkdirSync(path.dirname(overlay), { recursive: true })
    writeFileSync(dest, readFileSync(proposal))
    writeFileSync(overlay, safeDump(data))
    const problems = await this.merged()
    if (problems.length === 0) return []
    if (before === undefined) rmSync(overlay)
    else writeFileSync(overlay, before)
    rmSync(dest)
    return ["the merged backlog is invalid:", ...problems]
  }

  private async merged() {
    // A backlog that no longer loads is a problem of the proposal, reported like any other.
    try {
      return await validate(this.eng.root, await load(this.eng.root, this.eng.cfg), this.eng.cfg)
    } catch (error) {
      if (error instanceof BacklogError) return [error.message]
      throw error
    }
  }
}

/** Gates without a model, judged in an isolated checkout of the current commit like any other task. */
export class VerifyStep {
  constructor(readonly eng: Engine) {}

  private async inCheckout<T>(task: Task, name: string, fn: (ws: Workspace) => Promise<T>) {
    const ws = make(this.eng.root, this.eng.git, this.eng.cfg, `${task.id}-${name}`)
    try {
      ws.open(this.eng.git.head())
      return await fn(ws)
    } finally {
      ws.close()
    }
  }

  /** A split parent is done when its subtasks are green and its own gates pass on what they built together. */
  async parent(task: Task) {
    const eng = this.eng
    const recorded = eng.state.task(task.id).checkpoint
    const checkpoint = typeof recorded === "string" && recorded ? recorded : eng.git.head()
    const changed = parentFiles(eng.git.changedFiles(checkpoint), task)
    const lockedChanged = changed.filter((file) => matches(file, task.locked))
    const results = await this.inCheckout(task, "parent", async (ws) => (await eng.gates(ws.path)).runAll(task, changed, lockedChanged, checkpoint))
    if (results.length > 0 && results.every((item) => item.ok) && results.length === task.gates.length) {
      eng.state.set(task.id, { status: DONE, commit: eng.git.head() })
      eng.state.log("split_parent_done", task.id)
      console.log(`[DONE] ${task.id} (all subtasks green)`)
      return
    }
    const failed = results.find((item) => !item.ok) as GateResult
    eng.state.set(task.id, { status: BLOCKED, reason: `${failed.name}: ${failed.summary}\n${failed.detail}` })
    eng.recorder.blocked(task, String(eng.state.task(task.id).reason))
    await eng.notify("BLOCKED", `${task.id}: subtasks green but parent gates fail`)
  }

  /** A `verify` task: every gate runs (no early stop), the result is committed as evidence, the phase is tagged. */
  async only(task: Task) {
    const eng = this.eng
    eng.state.set(task.id, { status: RUNNING, checkpoint: eng.git.head() })
    const results = await this.inCheckout(task, "verify", async (ws) => {
      const gates = await eng.gates(ws.path)
      const out: GateResult[] = []
      for (const gate of task.gates) out.push(await gates.runOne(gate, task, [], []))
      return out
    })
    const failed = results.filter((item) => !item.ok)
    const runDir = eng.runDir(task.id, "verify")
    const replay = eng.recorder.attempt(task, 1, "verify", "", newResult(0, { subtype: "no-model" }), results, runDir, "(no model)")
    if (failed.length > 0) {
      eng.state.set(task.id, { status: BLOCKED, reason: failed.map((item) => `${item.name}: ${item.summary}\n${item.detail}`).join("\n") })
      eng.recorder.blocked(task, String(eng.state.task(task.id).reason))
      await eng.notify("BLOCKED", `${task.id}: phase gate failed`)
      console.log(`[BLOCKED] ${task.id} phase gate failed`)
      return
    }
    const evidence = eng.recorder.evidence(eng.root, task, 1, "verify", results, replay)
    const commit = evidence
      ? eng.git.commitPaths(
          `${eng.prefix()}[${task.id}] ${task.title}: gates green`,
          [evidence, eng.recorder.ledgerRel(task.id)].filter(Boolean),
        )
      : eng.git.head()
    eng.state.set(task.id, { status: DONE, commit })
    eng.git.tag(task.id.toLowerCase())
    console.log(`[DONE] ${task.id} phase gate green`)
  }
}

/** The run stops for a person: CI stayed red after the fix rounds. */
export class CiHalt extends Error {}

/**
 * Pushes a green commit and waits for its pipeline; the task is DONE only when the pipeline is green. A red pipeline
 * gets `ci.fix_rounds` model runs under the task's own gates, then the run stops for a person.
 */
export class CiStep {
  constructor(
    readonly eng: Engine,
    readonly attempts: AttemptRunner,
  ) {}

  pending() {
    return Object.entries(this.eng.state.data.tasks)
      .filter(([, record]) => record.status === CI_PENDING)
      .map(([id]) => id)
      .sort()
  }

  async gate(task: Task) {
    const eng = this.eng
    const ci = eng.ci
    if (ci === undefined) {
      eng.state.set(task.id, { status: DONE })
      return
    }
    const ciCfg = isMapping(eng.cfg.ci) ? eng.cfg.ci : {}
    const rounds = Number(ciCfg.fix_rounds ?? 2)
    let last = { ok: false, summary: "", detail: "" }
    for (let round = 0; round <= rounds; round++) {
      const error = await ci.push()
      last = error ? { ok: false, summary: `git push failed: ${Array.from(error).slice(0, 300).join("")}`, detail: error } : await ci.wait(eng.git.head())
      eng.state.log("ci_result", task.id, { round, ok: last.ok, summary: last.summary })
      console.log(`[CI] ${task.id} round ${round}: ${last.ok ? "green" : "RED"} - ${last.summary}`)
      if (last.ok) {
        eng.state.set(task.id, { status: DONE, commit: eng.git.head() })
        return
      }
      if (round === rounds || error) break
      await this.fix(task, round + 1, `CI is red: ${last.summary}\n${last.detail}`)
    }
    await eng.notify("CI_RED", `${task.id}: ${last.summary}`)
    eng.state.log("ci_halt", task.id, { reason: Array.from(last.summary).slice(0, 500).join("") })
    throw new CiHalt(
      `CI is red after ${task.id} (${last.summary}); fix the branch, then start the harness again - it checks this ` +
        "commit's pipeline before it continues",
    )
  }

  /** One model run on top of the pushed commit, under the gates of the task; its commit is pushed by the caller. */
  private async fix(task: Task, round: number, failure: string) {
    const eng = this.eng
    const base = eng.git.head()
    const ws = make(eng.root, eng.git, eng.cfg, `${task.id}-ci${round}`)
    try {
      ws.open(base)
      const runDir = eng.runDir(task.id, `ci-fix-${round}`)
      const extras = { verify: eng.verifyText(task), failure, history: "" }
      const contract = eng.ctx.build("fix", task, extras)
      mkdirSync(runDir, { recursive: true })
      const req: RunRequest = {
        taskId: task.id,
        workdir: ws.path,
        runDir,
        contractPath: eng.ctx.writeContract(runDir, contract, task, extras),
        contractText: contract,
        identityPath: eng.identityPath,
        identityText: eng.identityText,
        scopeFile: eng.recorder.scope(runDir, task),
        maxTurns: task.max_turns,
        model: eng.modelFor(task),
      }
      const result = await callModel(this.attempts.caller(), req, task.id)
      const judged = await this.attempts.judge(task, ws, base)
      eng.recorder.attempt(task, round, "ci-fix", contract, result, judged.results, runDir, req.model ?? "")
      if (judged.changed.length > 0 && judged.results.length > 0 && judged.results.every((item) => item.ok))
        this.attempts.commit(ws, `${eng.prefix()}[${task.id}] CI fix, round ${round}\n\n${Array.from(failure.split("\n")[0] ?? "").slice(0, 200).join("")}`, task)
    } catch (error) {
      // A fix git refuses is no fix; the next pipeline tells.
      if (!(error instanceof GitError)) throw error
    } finally {
      ws.close()
    }
  }
}
