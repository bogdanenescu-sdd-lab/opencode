// The orchestrator: a deterministic state machine around a model adapter. Ported from gen-harness orchestrator.py.
//
// Decisions the harness takes deterministically:
//   * which task runs next    (topological order, tie-break phase, priority, position)
//   * what the model sees     (the contract rendered from repository files, size-bounded)
//   * where the model works   (an isolated checkout; only a task that passes every gate is integrated)
//   * whether a task is done  (gates only: scope, locks, placeholders, size, build, tests, stack checks)
//   * what a failure means    (task, timeout, env, infra, auth, limit, overflow: only the task's own cost an attempt)
//
// This module is the run loop and the scheduling; the work of one task is in attempts.ts, the steps around it in
// steps.ts, the collaborators in runtime.ts. Constructing an Orchestrator writes nothing; `run` does.
//
// Not yet here (HX-10): phase sign-off, a shared remote, and updating the plan when submissions change. A project
// that turns one of them on is refused at the start of a run rather than run without it.

import { AttemptRunner } from "./attempts.js"
import { load, type Task, topoOrder, validate } from "./backlog.js"
import { runOver } from "./costs.js"
import { waiting } from "./documents.js"
import { changes, describe, type Change } from "./governance.js"
import { approveRules } from "./review.js"
import { Engine, type Ports } from "./runtime.js"
import { BLOCKED, DONE, PENDING, SPLIT } from "./state.js"
import { CiStep, SplitStep, VerifyStep } from "./steps.js"
import { stale } from "./trace.js"
import { clearStale } from "./workspace.js"
import { isMapping } from "./yaml.js"

export const LOCKED_OUT = 5
export const BUDGET = 4
export const RULES = 6

/** The run stops with a message for the person, as gen-harness's SystemExit does (exit code 1). */
export class Stop extends Error {}

export class Orchestrator {
  readonly eng: Engine
  readonly attempts: AttemptRunner
  readonly ciStep: CiStep
  readonly splitStep: SplitStep
  readonly verify: VerifyStep
  /** set by the command line on a terminal: the approver's name, or undefined */
  askApproval?: (pending: Change[]) => string | undefined

  private constructor(
    readonly root: string,
    readonly cfg: Record<string, unknown>,
    readonly dryRun: boolean,
    ports: Ports,
  ) {
    this.eng = new Engine(root, cfg, dryRun, ports)
    this.attempts = new AttemptRunner(this.eng)
    this.ciStep = new CiStep(this.eng, this.attempts)
    this.splitStep = new SplitStep(this.eng, this.attempts, (task, ws, checkpoint, reason) => this.attempts.block(task, ws, checkpoint, reason))
    this.verify = new VerifyStep(this.eng)
    this.attempts.onGreen = (task) => this.ciStep.gate(task)
    this.attempts.onSplit = (task, checkpoint, failure) => this.splitStep.run(task, checkpoint, failure)
  }

  /** `ports` may inject git, adapter, ci, notifier, state or clock (see runtime.ts); the defaults are the real ones. */
  static async create(root: string, cfg: Record<string, unknown>, dryRun = false, ports: Ports = {}) {
    const orchestrator = new Orchestrator(root, cfg, dryRun, ports)
    await orchestrator.reload()
    return orchestrator
  }

  get state() {
    return this.eng.state
  }

  get git() {
    return this.eng.git
  }

  get tasks() {
    return this.eng.tasks
  }

  // -- backlog ------------------------------------------------------------------------------------------------------
  async reload() {
    const tasks = await load(this.root, this.cfg)
    const problems = await validate(this.root, tasks, this.cfg)
    if (problems.length > 0) throw new Stop(`backlog invalid:\n  ${problems.join("\n  ")}`)
    this.eng.tasks = tasks
  }

  order() {
    return topoOrder(this.tasks)
  }

  children(id: string) {
    return Object.values(this.tasks).filter((task) => task.parent === id)
  }

  /** Spec files a pending task cites that a person has not approved yet (trace.require_approved). */
  waitingForApproval(task: Task) {
    return this.state.status(task.id) === PENDING ? waiting(this.root, task, this.cfg) : []
  }

  runnable(task: Task) {
    const status = this.state.status(task.id)
    if (status === SPLIT) {
      const kids = this.children(task.id)
      return kids.length > 0 && kids.every((kid) => this.state.status(kid.id) === DONE)
    }
    if (status !== PENDING || this.waitingForApproval(task).length > 0) return false
    return task.deps.every((dep) => this.state.status(dep) === DONE)
  }

  nextTask(only?: string) {
    return this.order().find((task) => (!only || task.id === only) && this.runnable(task))
  }

  allDone() {
    return Object.values(this.tasks).every((task) => this.state.status(task.id) === DONE)
  }

  blocked() {
    return Object.values(this.tasks)
      .filter((task) => this.state.status(task.id) === BLOCKED)
      .map((task) => task.id)
  }

  // -- rules ----------------------------------------------------------------------------------------------------------
  /**
   * True when the rules equal what a person approved. Otherwise ask on the terminal when there is one; without one,
   * say how to approve and return false (the caller stops).
   */
  async rulesApproved() {
    const pending = changes(this.root, this.cfg)
    if (pending.length === 0) return true
    const name = this.askApproval?.(pending)
    if (name) {
      await approveRules(this.root, this.cfg, this.state, name)
      console.log(`rules approved by ${name}`)
      return true
    }
    this.state.log("rules_approval_needed", null, { changes: pending.slice(0, 50) })
    await this.eng.notify("RULES_APPROVAL", `${pending.length} rule change(s) wait for a person's approval`)
    console.log(`The rules of this project differ from what was approved:\n${describe(pending)}`)
    console.log("Nothing runs until a person approves them: `sdd-harness rules approve --by NAME`.")
    return false
  }

  // -- main loop ------------------------------------------------------------------------------------------------------
  async run(forever: boolean, once: boolean, only: string | undefined, maxTasks: number) {
    const unsupported = this.notYetSupported()
    if (unsupported) throw new Stop(unsupported)
    if (!this.state.acquireRunLock()) {
      console.log("another harness run is working on this project (run.lock is held); not starting a second one")
      return LOCKED_OUT
    }
    try {
      if (!(await this.rulesApproved())) return RULES
      await this.start()
      return await this.loop(forever, once, only, maxTasks)
    } finally {
      this.state.releaseRunLock()
    }
  }

  /** A setting the port does not carry out yet; running without it would quietly do something else. */
  private notYetSupported() {
    const git = section(this.cfg, "git")
    const review = section(this.cfg, "review")
    const planning = section(this.cfg, "planning")
    const ci = section(this.cfg, "ci")
    if (git.remote) return "git.remote (team work through a shared repository) arrives with HX-10; remove it to run"
    if (review.phase_signoff) return "review.phase_signoff arrives with HX-10; remove it to run"
    if (planning.auto_update !== false && this.state.has("STAGE-1"))
      return "this project was planned through the stages, whose updates arrive with HX-10; set planning.auto_update: false to run"
    if (ci.enabled && !this.dryRun && this.eng.ci === undefined) return "ci.enabled: the GitLab and GitHub backends arrive with HX-9b; set ci.enabled: false to run"
    return ""
  }

  private async start() {
    const eng = this.eng
    eng.writeIdentity()
    const recovered = this.state.recoverRunning()
    clearStale(this.root, eng.git, this.cfg)
    for (const id of recovered) {
      const checkpoint = this.state.task(id).checkpoint
      if (typeof checkpoint === "string" && checkpoint && section(this.cfg, "isolation").mode === "in-place") eng.git.resetTo(checkpoint, eng.cleanRoots(this.tasks[id]))
      this.state.log("recovered_after_crash", id)
    }
    const orphans = this.state.orphans(this.tasks)
    if (orphans.length > 0) {
      this.state.log("state_orphans", null, { tasks: orphans })
      console.log(`[warn] ${orphans.length} state record(s) have no task in the backlog: ${orphans.slice(0, 8).join(", ")}`)
    }
    this.state.log("run_started", null, { toolchain: await eng.captureToolchain(), ...eng.adapter.describe(), ...eng.replayBase })
    // A commit whose pipeline was not green when the last run ended.
    for (const id of this.ciStep.pending()) {
      const task = this.tasks[id]
      if (!task) continue
      console.log(`[CI] ${id}: checking the pipeline of its commit before any new work`)
      await this.ciStep.gate(task)
    }
  }

  private async loop(forever: boolean, once: boolean, only: string | undefined, maxTasks: number) {
    const eng = this.eng
    let processed = 0
    while (true) {
      const applied = await eng.git.applyInbox()
      const refused = [...eng.git.inboxRefused]
      if (refused.length > 0) eng.git.inboxRefused = []
      // Application code does not come in through the inbox.
      for (const [commit, files] of refused) {
        this.state.log("inbox_refused", null, { commit, files: files.slice(0, 20) })
        const invalid = files[0]?.startsWith("invalid: ") ?? false
        console.log(
          `[inbox] ${commit} not applied: ` +
            (invalid
              ? `it would leave a project that cannot run (${Array.from(files[0]?.slice(9) ?? "").slice(0, 200).join("")})`
              : `it changes ${files.slice(0, 3).join(", ")}, which only a task may change`),
        )
        if (invalid) await eng.notify("INBOX_REFUSED", `inbox commit ${commit} would break the backlog or the configuration`)
      }
      if (applied.length > 0) {
        this.state.log("inbox_applied", null, { commits: applied })
        console.log(`[inbox] applied ${applied.join(", ")}`)
      }
      // Rules that arrived through the inbox.
      if (applied.length > 0 && !(await this.rulesApproved())) return RULES
      await this.reload()
      this.reopenStale()
      this.state.reload()
      const spent = runOver(budget(this.cfg), eng.runUsage)
      if (spent) {
        this.state.log("run_budget_reached", null, { usage: eng.runUsage })
        await eng.notify("BUDGET", `run budget reached: ${spent}`)
        console.log(`Run budget reached (${spent}); stopping before the next task.`)
        return BUDGET
      }
      const task = this.nextTask(only)
      if (!task) {
        if (this.allDone()) {
          const tag = String(section(this.cfg, "git").tag_complete ?? "")
          if (tag) eng.git.tag(tag)
          this.state.log("all_done")
          await eng.notify("ALL_DONE", "all backlog tasks are green")
          console.log("All tasks DONE.")
          return 0
        }
        if (forever) {
          this.state.log("idle_waiting_for_unblock")
          await eng.clock.sleep(Number(this.cfg.poll_seconds ?? 600))
          continue
        }
        this.explainIdle()
        return 2
      }
      await this.execute(task)
      processed += 1
      if (once || (maxTasks && processed >= maxTasks)) return 0
    }
  }

  /**
   * With `trace.rebuild_stale`: a finished task whose cited specification section changed since it was accepted goes
   * back to PENDING, so the run builds it again against the new text. Only the tasks whose own section changed are
   * reopened.
   */
  private reopenStale() {
    if (!section(this.cfg, "trace").rebuild_stale) return
    const found = stale(this.root, this.tasks, this.state)
    for (const id of [...new Set(found.map(([taskId]) => taskId))].sort()) {
      const refs = found.filter(([taskId]) => taskId === id).map(([, ref]) => ref)
      this.state.set(id, { status: PENDING, attempts: 0, reason: null, last_failure: null, history: [], checkpoint: null, handover: "", spec_sha: null })
      this.state.log("task_reopened", id, { reason: "specification changed", refs })
      console.log(`[stale] ${id} is built again: ${refs.join(", ")} changed after it was accepted`)
    }
  }

  private explainIdle() {
    const waitingFor = Object.values(this.tasks)
      .map((task) => this.waitingForApproval(task))
      .filter((files) => files.length > 0)
    if (waitingFor.length > 0) console.log(`${waitingFor.length} task(s) wait for a person to approve: ${[...new Set(waitingFor.flat())].sort().join(", ")}`)
    console.log("No runnable task (remaining tasks are blocked, wait for approval, or depend on such tasks).")
  }

  // -- one task -------------------------------------------------------------------------------------------------------
  async execute(task: Task) {
    if (this.state.status(task.id) === SPLIT) return this.verify.parent(task)
    if (task.kind === "verify") return this.verify.only(task)
    return this.attempts.execute(task)
  }
}

function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}

function budget(cfg: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(section(cfg, "budget")).map(([key, value]) => [key, Number(value) || 0]))
}
