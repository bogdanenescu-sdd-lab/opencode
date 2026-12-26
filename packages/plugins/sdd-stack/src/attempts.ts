// One task through its escalation ladder: contract, model run, containment check, gates, then integrate or fail.
// Ported from gen-harness attempts.py.
//
// What is deterministic here: the contract of each step, what counts as a charged failure, and the order of the
// checks after the model returns (hand-over note, ignored files removed, prepare commands, gates, containment).

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { RunRequest } from "./adapters/base.js"
import { inheritedLocks, type Task } from "./backlog.js"
import { readable } from "./checks.js"
import { ContextTooLarge, digest, TemplateError } from "./context.js"
import { add, of, taskOver } from "./costs.js"
import { ENV } from "./failures.js"
import { type GateFn, GateResult } from "./gates.js"
import { GitError } from "./git.js"
import { matches } from "./glob.js"
import { commit as commitJudged, moved, note, restore, tree } from "./judged.js"
import { callModel, type Caller, unreachable } from "./modelcall.js"
import { earlierTests, installedOnce, testsProtected } from "./protect.js"
import { text as redact } from "./redact.js"
import type { Engine } from "./runtime.js"
import { BLOCKED, CI_PENDING, DONE, RUNNING } from "./state.js"
import { sectionHashes } from "./trace.js"
import { breaches, type Snapshot, snapshot } from "./tripwire.js"
import { make, type Workspace } from "./workspace.js"
import { maySplit } from "./splitting.js"
import { isMapping } from "./yaml.js"

export type Step = Record<string, unknown>

export class AttemptRunner {
  /** called for a task whose commit awaits CI */
  onGreen?: (task: Task) => Promise<void>
  /** called when the ladder reaches the split step */
  onSplit?: (task: Task, checkpoint: string, failure: string) => Promise<void>
  /** existing test files the current task may not change (protect.ts) */
  keptTests = new Set<string>()
  /** the task and starting point that set belongs to */
  private keptFor = ["", ""]
  /** the checkout the gates last looked at, as a git tree (judged.ts) */
  judgedTree = ""

  constructor(readonly eng: Engine) {}

  /** The engine as the model caller sees it. */
  caller(): Caller {
    const eng = this.eng
    return {
      adapter: eng.adapter,
      cfg: eng.cfg,
      dryRun: eng.dryRun,
      clock: eng.clock,
      log: (event, task, fields) => eng.state.log(event, task, fields),
      notify: (event, message) => eng.notify(event, message),
    }
  }

  async execute(task: Task, ladder?: Step[], extraGates?: Record<string, GateFn>, extras: Record<string, string> = {}) {
    const eng = this.eng
    const record = eng.state.task(task.id)
    const checkpoint = startingPoint(record, eng.git.head(), section(eng.cfg, "isolation").mode !== "in-place")
    eng.state.set(task.id, { status: RUNNING, checkpoint })
    const inherited = inheritedLocks(task, eng.tasks, eng.cfg, (id) => eng.commitFiles(id))
    const effective = inherited.length > 0 ? { ...task, locked: [...task.locked, ...inherited.filter((item) => !task.locked.includes(item))] } : task
    this.keepTests(effective, checkpoint)
    const ws = make(eng.root, eng.git, eng.cfg, effective.id)
    try {
      ws.open(checkpoint)
      await this.attempts(effective, ws, checkpoint, ladder ?? eng.ladder(effective), extraGates, extras)
    } finally {
      ws.close()
    }
  }

  /**
   * Which existing files this task may not change, from the files at its starting point (protect.ts): the tests of
   * finished work, and for a setup task the architecture files that are already installed.
   */
  private keepTests(task: Task, checkpoint: string) {
    const eng = this.eng
    const existing = eng.git.filesAt(checkpoint, ".")
    const own = eng.commitFiles(task.id)
    this.keptTests = new Set([...(testsProtected(eng.cfg) ? earlierTests(task, eng.cfg, existing, own) : []), ...installedOnce(task, eng.cfg, existing, own)])
    this.keptFor = [task.id, checkpoint]
  }

  private async attempts(task: Task, ws: Workspace, checkpoint: string, ladder: Step[], extraGates: Record<string, GateFn> | undefined, extras: Record<string, string>) {
    const eng = this.eng
    const st = eng.state
    const record = st.task(task.id)
    const history = Array.isArray(record.history) ? record.history.map(String) : []
    let failure = String(record.last_failure || "")
    let handover = String(record.handover || "")
    // The workspace holds nothing of an earlier attempt.
    let fresh = true
    while (Number(st.task(task.id).attempts) < ladder.length) {
      const attempt = Number(st.task(task.id).attempts)
      const step = ladder[attempt] ?? {}
      let mode = String(step.mode)
      if (mode === "split") {
        if (this.onSplit && maySplit(task, eng.cfg)) return this.onSplit(task, checkpoint, failure)
        break
      }
      const spent = taskOver(budget(eng.cfg), usageOf(st.task(task.id).usage))
      if (spent) return this.block(task, ws, checkpoint, `budget: ${spent}`)
      if (step.reset) ws.reset(checkpoint, eng.cleanRoots(task))
      else if (fresh && attempt > 0)
        // Resumed after a crash or restart: the earlier attempt's files are gone, so a step that continues "what is
        // in the tree" would lie. Use the contract of the last step that starts from the checkpoint.
        mode = String([...ladder.slice(0, attempt)].reverse().find((item) => item.reset)?.mode ?? ladder[0]?.mode)
      fresh = false
      const runDir = eng.runDir(task.id, `attempt-${attempt + 1}-${mode}`)
      const parts = { ...extras, verify: eng.verifyText(task), failure, history: history.slice(-4).join("\n"), handover }
      const contract = this.build(mode, task, parts)
      if (contract instanceof Error) return this.block(task, ws, checkpoint, contract.message)
      mkdirSync(runDir, { recursive: true })
      const model = eng.modelFor(task, step)
      const [identityPath, identityText] = eng.identityFor(task)
      const req: RunRequest = {
        taskId: task.id,
        workdir: ws.path,
        runDir,
        contractPath: eng.ctx.writeContract(runDir, contract, task, parts),
        contractText: contract,
        identityPath,
        identityText,
        scopeFile: eng.recorder.scope(runDir, task),
        maxTurns: Math.trunc(task.max_turns * Number(step.turns_factor ?? 1)),
        model,
        budgetUsd: Number(budget(eng.cfg).attempt_usd || 0),
      }
      const before = this.snapshot(ws)
      const result = await callModel(this.caller(), req, task.id)
      const gone = unreachable(result, eng.dryRun)
      if (gone) return this.block(task, ws, checkpoint, gone)
      handover = this.handover(ws, runDir)
      const judged = await this.judge(task, ws, checkpoint, extraGates)
      const breach = before ? await breaches(before, this.snapshot(ws) ?? {}, st.dir) : []
      if (breach.length > 0)
        return this.block(
          task,
          ws,
          checkpoint,
          `containment: the attempt changed ${breach.join(", ")} - files outside its checkout. Inspect them before ` +
            "unblocking; a sandbox (sandbox.command) prevents this.",
          "CONTAINMENT",
        )
      const results = this.flakyBudget(task, judged.results)
      const ok = results.length > 0 && results.every((item) => item.ok) && results.length === task.gates.length
      const replay = eng.recorder.attempt(task, attempt + 1, mode, contract, result, results, runDir, model)
      st.set(task.id, { usage: add(usageOf(st.task(task.id).usage), of(result)), handover })

      if (ok && (judged.changed.length > 0 || eng.dryRun)) return this.integrate(task, ws, attempt + 1, mode, results, contract, replay, judged.changed)
      // All gates green but nothing changed: the run did no work, so it is not a success.
      const failed = ok ? new GateResult("nochange", false, "the run changed no file", "") : (results.find((item) => !item.ok) as GateResult)
      // The environment, not the task: nothing is charged, a person fixes it.
      if (failed.kind === ENV) return this.block(task, ws, checkpoint, `environment: gate \`${failed.name}\` could not run - ${failed.summary}\n${failed.detail}`)
      failure = `Gate \`${failed.name}\` failed: ${failed.summary}\n${failed.detail}`
      if (result.overflow) failure += "\nNOTE: the previous attempt ran out of context. Read fewer/smaller files."
      history.push(`attempt ${attempt + 1} (${mode}): ${failed.name} - ${failed.summary}`)
      st.set(task.id, { attempts: attempt + 1, last_failure: failure, history: [...history] })
      console.log(`[FAIL] ${task.id} attempt ${attempt + 1} (${mode}): ${failed.name} - ${failed.summary}`)
    }
    return this.block(task, ws, checkpoint, failure || "escalation ladder exhausted")
  }

  /** The contract of a step, or the reason it cannot be rendered. */
  private build(mode: string, task: Task, parts: Record<string, string>) {
    // A contract over budget or a broken template blocks the task with its message.
    try {
      return this.eng.ctx.build(mode, task, parts)
    } catch (error) {
      if (error instanceof ContextTooLarge || error instanceof TemplateError) return error
      throw error
    }
  }

  /**
   * The fixed order after a model run: drop ignored files, run the prepare commands (formatters), then look at what
   * changed and run the gates on exactly that.
   */
  async judge(task: Task, ws: Workspace, checkpoint: string, extraGates?: Record<string, GateFn>) {
    const eng = this.eng
    // Judged outside a normal attempt (a pipeline fix round).
    if (this.keptFor[0] !== task.id || this.keptFor[1] !== checkpoint) this.keepTests(task, checkpoint)
    if (section(eng.cfg, "isolation").clean_ignored !== false) ws.cleanIgnored()
    const prep = await (await eng.gates(ws.path, extraGates)).prepare(task)
    const changed = ws.git.changedFiles(checkpoint)
    // What the gates look at; nothing else may be committed.
    this.judgedTree = tree(ws.path)
    const files = readable(ws.path, changed)
    if (prep !== undefined || !files[0]) return { changed, results: [prep ?? new GateResult("files", files[0], files[1], files[2])] }
    const lockedChanged = changed.filter((file) => matches(file, task.locked))
    const results = await this.runGates(task, ws, changed, lockedChanged, checkpoint, extraGates)
    const late = moved(ws.path, this.judgedTree, tree(ws.path))
    if (late.length === 0) return { changed, results }
    // Code run by a gate (a test) wrote files: they were not judged, the attempt does not count.
    restore(ws.path, this.judgedTree, late)
    return { changed, results: [...results, new GateResult("unchanged", false, "files changed while the gates ran", note(late))] }
  }

  /** Runs the gates; an ENV failure waits (env.poll_seconds) and runs the gates again, up to env.max_waits. */
  async runGates(task: Task, ws: Workspace, changed: string[], lockedChanged: string[], checkpoint: string, extraGates?: Record<string, GateFn>) {
    const eng = this.eng
    const env = section(eng.cfg, "env")
    for (let waits = 0; ; waits++) {
      const gates = await eng.gates(ws.path, extraGates)
      gates.protectedChanged = changed.filter((file) => this.keptTests.has(file) && !lockedChanged.includes(file)).sort()
      const results = await gates.runAll(task, changed, lockedChanged, checkpoint)
      const failed = results.find((item) => !item.ok)
      if (!failed || failed.kind !== ENV || waits >= Number(env.max_waits)) return results
      eng.state.log("env_wait", task.id, { gate: failed.name, summary: cut(failed.summary, 200), wait: waits + 1 })
      if (waits === 0) {
        await eng.notify("ENV_DOWN", `${task.id}: ${failed.name} cannot run - ${cut(failed.summary, 200)}`)
        console.log(`[ENV] ${task.id}: ${failed.name} cannot run (${cut(failed.summary, 100)}); waiting, no attempt is charged`)
      }
      await eng.clock.sleep(Number(env.poll_seconds))
    }
  }

  /** A pass on rerun is accepted only while the phase has flaky budget left (gates.flaky.max_per_phase). */
  private flakyBudget(task: Task, results: GateResult[]) {
    const eng = this.eng
    const limit = Number(section(section(eng.cfg, "gates"), "flaky").max_per_phase || 0)
    if (!limit || !results.some((item) => item.flaky)) return results
    const used = Object.values(eng.tasks).filter((other) => {
      if (other.phase !== task.phase || other.id === task.id || !eng.state.has(other.id)) return false
      const flaky = eng.state.task(other.id).flaky
      return Array.isArray(flaky) ? flaky.length > 0 : Boolean(flaky)
    }).length
    if (used < limit) return results
    return results.map((item) =>
      item.flaky
        ? new GateResult(item.name, false, `passed only on a rerun, and phase ${task.phase} has used its flaky budget (${limit}); make the test reliable`, item.detail)
        : item,
    )
  }

  private snapshot(ws: Workspace): Snapshot | undefined {
    const eng = this.eng
    if (section(eng.cfg, "isolation").tripwire === false) return undefined
    return snapshot(eng.git, eng.state.dir, ws.isolated)
  }

  /** Takes the note the attempt left for the next one out of the checkout (it is never part of a change). */
  private handover(ws: Workspace, runDir: string) {
    const rel = String(this.eng.cfg.handover_file || "")
    const file = rel ? path.join(ws.path, rel) : ""
    if (!file || !existsSync(file) || !statSync(file).isFile()) return ""
    const lines = readFileSync(file, "utf8").trim().split(/\r\n|\r|\n/)
    rmSync(file)
    const max = Number(section(this.eng.cfg, "context").handover_max_lines ?? 40)
    const text = redact(cut(lines.slice(0, max).join("\n"), 4000))
    writeFileSync(path.join(runDir, "handover.md"), text)
    return text
  }

  /** Commits what the gates judged, plus the two evidence files the harness wrote for this task since; nothing else. */
  commit(ws: Workspace, message: string, task: Task) {
    const folder = String(this.eng.cfg.evidence_dir || "-")
    return commitJudged(ws, message, this.judgedTree, [`${folder}/${task.id}.json`, `${folder}/${task.id}.ledger.jsonl`])
  }

  async integrate(task: Task, ws: Workspace, attempt: number, mode: string, results: GateResult[], contract: string, replay: Record<string, unknown>, changed: string[] = []) {
    const eng = this.eng
    const st = eng.state
    eng.recorder.evidence(ws.path, task, attempt, mode, results, replay, changed)
    const message =
      `${eng.prefix()}[${task.id}] ${task.title}\n\nattempt=${attempt} mode=${mode} ` +
      `gates=${results.map((item) => item.name).join(",")} contract=${digest(contract)}`
    const commit = this.tryCommit(ws, message, task)
    if (commit instanceof GitError) return this.block(task, ws, String(st.task(task.id).checkpoint), `integration failed: ${commit.message}`)
    const fields = {
      commit,
      attempts: attempt,
      reason: null,
      handover: "",
      spec_sha: sectionHashes(eng.root, task.spec),
      flaky: results.filter((item) => item.flaky).map((item) => item.name),
    }
    if (this.onGreen && eng.ci !== undefined) {
      // Accepted locally; DONE only when its pipeline is green.
      st.set(task.id, { status: CI_PENDING, ...fields })
      st.log("task_green", task.id, { commit, attempt })
      await this.onGreen(task)
    } else st.set(task.id, { status: DONE, ...fields })
    st.log("task_done", task.id, { commit, attempt })
    console.log(`[DONE] ${task.id} ${task.title} (attempt ${attempt})`)
  }

  private tryCommit(ws: Workspace, message: string, task: Task) {
    // A commit git refuses, or one that holds unjudged files, blocks the task with git's reason.
    try {
      return this.commit(ws, message, task)
    } catch (error) {
      if (error instanceof GitError) return error
      throw error
    }
  }

  async block(task: Task, ws: Workspace | undefined, checkpoint: string, reason: string, event = "BLOCKED") {
    const eng = this.eng
    if (ws) {
      const saved = ws.git.saveWork(eng.runDir(task.id, "discarded-work"), checkpoint)
      if (saved)
        console.log(`[${task.id}] saved the unfinished work (${saved} untracked files plus the diff) to ${eng.cfg.runs_dir}/${task.id}/discarded-work`)
      ws.reset(checkpoint, eng.cleanRoots(task))
    }
    eng.state.set(task.id, { status: BLOCKED, reason })
    eng.state.log("task_blocked", task.id, { reason: cut(reason, 500) })
    eng.recorder.blocked(task, reason)
    await eng.notify(event, `${task.id}: ${cut(reason, 300)}`)
    console.log(`[BLOCKED] ${task.id}: ${reason ? (reason.split(/\r\n|\r|\n/)[0] ?? "") : ""}`)
  }
}

/**
 * Where an attempt starts. A task resumed after a crash continues from its checkpoint, except in an isolated
 * worktree: the earlier attempt's files are gone with it, and starting from the commit the project is at now lets the
 * task be integrated when other work was committed in between (findings.md 3).
 */
export function startingPoint(record: Record<string, unknown>, head: string, isolated: boolean) {
  const recorded = typeof record.checkpoint === "string" ? record.checkpoint : ""
  return Number(record.attempts) > 0 && recorded && !isolated ? recorded : head
}

function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}

function budget(cfg: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(section(cfg, "budget")).map(([key, value]) => [key, Number(value) || 0]))
}

function usageOf(value: unknown) {
  return isMapping(value) ? (value as Record<string, number>) : undefined
}

/** The first `size` characters, counted as Python counts them. */
function cut(text: string, size: number) {
  return Array.from(text).slice(0, size).join("")
}
