// The commands behind the command line: preflight, validate, plan, status, prompt, unblock, identity and rules.
// Only unblock, identity --write and rules approve write anything; `validate` is the one place where everything that
// can be checked before a run is checked. Ported from gen-harness commands.py.

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { make as makeAdapter } from "./adapters/index.js"
import { OpenCodeAdapter } from "./adapters/opencode.js"
import { namedModels } from "./config.js"
import { BacklogError, load, type Task, validate as validateBacklog } from "./backlog.js"
import { missing } from "./confine.js"
import { ContextBuilder, digest, estimateTokens } from "./context.js"
import { fixed, report, total } from "./costs.js"
import { problems as documentProblems, waiting } from "./documents.js"
import { ExecEnv, runCommand } from "./execenv.js"
import { changes, describe, status as rulesStatus } from "./governance.js"
import { scan } from "./layout.js"
import type { Orchestrator } from "./orchestrator.js"
import { approvable, approve, approveRules, isApproved } from "./review.js"
import { enabled as signoffEnabled, sign, status as signoffStatus } from "./signoff.js"
import { PlanError, STAGE_IDS } from "./planning.js"
import { problems as ruleProblems } from "./rules.js"
import { NAMES } from "./stages.js"
import { BLOCKED, CI_PENDING, RUNNING, SPLIT, State } from "./state.js"
import { check as traceCheck, stale } from "./trace.js"
import { isMapping } from "./yaml.js"

export async function preflight(cfg: Record<string, unknown>, root: string) {
  const execenv = new ExecEnv(cfg, process.env, root)
  const adapter = makeAdapter(root, cfg, execenv)
  const checks = [
    { name: "git repository", cmd: "git rev-parse --git-dir" },
    // With OpenCode, the CLI check also finds every model the project names (HX-18).
    ...(adapter instanceof OpenCodeAdapter ? adapter.preflightChecks(namedModels(cfg)) : adapter.preflightChecks()),
  ]
  let failures = 0
  const problem = missing(execenv.preset)
  if (problem) {
    failures += 1
    console.log(`[FAIL] sandbox\n       ${problem}`)
  } else if (!execenv.wraps("model"))
    console.log(
      "[WARN] sandbox: the model runs directly on this machine, with your rights\n" +
        "       set `sandbox.preset: auto` and `sandbox.apply_to: [gates, model]`, or name a container in `sandbox.command`",
    )
  else console.log(`[ok ] sandbox: ${execenv.describe()}`)
  const budget = section(cfg, "budget")
  if (!["run_usd", "run_tokens", "task_usd", "task_tokens"].some((key) => budget[key]))
    console.log("[WARN] budget: no spending limit is set (budget.run_usd, budget.task_usd)")
  const own = (Array.isArray(cfg.preflight) ? cfg.preflight : []).filter(isMapping).map((check) => ({
    name: String(check.name),
    cmd: String(check.cmd),
    optional: Boolean(check.optional),
  }))
  for (const check of [...checks, ...own]) {
    // An adapter's check may bring its own environment (the one its model run gets).
    const proc = "env" in check && check.env ? await runCommand(check.cmd, root, 180, check.env) : await execenv.run(check.cmd, root, 120)
    const ok = proc.returncode === 0
    const optional = "optional" in check && Boolean(check.optional)
    failures += ok || optional ? 0 : 1
    console.log(`[${ok ? "ok " : optional ? "WARN" : "FAIL"}] ${check.name}`)
    if (!ok) {
      const lines = (proc.stdout + proc.stderr).trim().split("\n").filter(Boolean)
      console.log(`       ${lines.at(-1) ?? "(no output)"}`)
    }
  }
  return failures > 0 ? 1 : 0
}

/** The workspace AGENTS.md is the rendered identity; a message when it no longer matches the rules. */
export function identityDrift(root: string, cfg: Record<string, unknown>) {
  const file = path.join(root, "AGENTS.md")
  if (!existsSync(file)) return ""
  if (readFileSync(file, "utf8").trim() === new ContextBuilder(root, cfg).identity().trim()) return ""
  return "AGENTS.md differs from the identity rendered from the rules; run `sdd-harness identity --write`"
}

/**
 * [problems, warnings, number of tasks]: backlog rules, the chain between the stages, the reference rules, every
 * contract a run could render, and the ledger's integrity.
 */
export async function checkProject(root: string, cfg: Record<string, unknown>): Promise<[string[], string[], number]> {
  const problems: string[] = []
  const warnings: string[] = []
  let tasks: Record<string, Task> = {}
  try {
    tasks = await load(root, cfg)
    problems.push(...(await validateBacklog(root, tasks, cfg)))
  } catch (error) {
    // A backlog that does not load is the first problem, not a crash.
    if (!(error instanceof BacklogError)) throw error
    problems.push(error.message)
  }
  problems.push(...ruleProblems(root, cfg), ...documentProblems(root, cfg))
  const structure = scan(root, cfg)
  problems.push(...structure.slice(0, 25), ...(structure.length > 25 ? [`... and ${structure.length - 25} more file(s) outside the project structure`] : []))
  // Contracts can only be rendered from a backlog that loads.
  const renders = problems.length === 0
  problems.push(...traceCheck(root, tasks, cfg))
  if (renders) problems.push(...new ContextBuilder(root, cfg).checkAll(Object.values(tasks), section(cfg, "ladder") as Record<string, { mode: string }[]>))
  const state = new State(path.join(root, String(cfg.state_dir)))
  problems.push(...state.verifyChain())
  const orphans = state.orphans(tasks)
  if (orphans.length > 0) warnings.push(`${orphans.length} state record(s) have no task in the backlog: ${orphans.slice(0, 8).join(", ")}`)
  for (const [id, ref] of stale(root, tasks, state))
    warnings.push(`${id} is stale: its specification ${ref} changed after the task was accepted (\`sdd-harness unblock ${id}\` builds it again)`)
  const drafts = [...new Set(Object.values(tasks).flatMap((task) => waiting(root, task, cfg)))].sort()
  if (drafts.length > 0) warnings.push(`not approved yet (tasks citing them will not run): ${drafts.join(", ")}`)
  const pending = changes(root, cfg)
  if (pending.length > 0)
    warnings.push(
      `${pending.length} rule change(s) wait for a person's approval (\`sdd-harness rules approve --by NAME\`): ` +
        pending
          .slice(0, 6)
          .map((item) => item.file)
          .join(", "),
    )
  const drift = identityDrift(root, cfg)
  if (drift) warnings.push(drift)
  return [problems, warnings, Object.keys(tasks).length]
}

export async function validate(root: string, cfg: Record<string, unknown>) {
  const [problems, warnings, count] = await checkProject(root, cfg)
  console.log(problems.length > 0 ? problems.join("\n") : `backlog OK: ${count} tasks, DAG acyclic, specs resolved, contracts render within budget, ledger intact`)
  for (const warning of warnings) console.log(`warning: ${warning}`)
  return problems.length > 0 ? 1 : 0
}

export function plan(orch: Orchestrator) {
  orch.order().forEach((task, index) => {
    console.log(
      `${String(index + 1).padStart(3)}. [${orch.state.status(task.id).padEnd(10)}] P${task.phase} ${task.id.padEnd(9)} ${task.kind.padEnd(10)} ${task.title}` +
        (task.slice ? `  [${task.slice}]` : "") +
        (task.deps.length > 0 ? `  <- ${task.deps.join(", ")}` : ""),
    )
  })
  return 0
}

export function status(orch: Orchestrator, cost = false) {
  if (cost) {
    console.log(report(orch.state.entries(), Object.fromEntries(Object.values(orch.tasks).map((task) => [task.id, task.kind]))))
    return 0
  }
  const counts = new Map<string, number>()
  for (const task of Object.values(orch.tasks)) counts.set(orch.state.status(task.id), (counts.get(orch.state.status(task.id)) ?? 0) + 1)
  console.log(
    [...counts]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, value]) => `${key}=${value}`)
      .join("  "),
  )
  for (const task of orch.order()) {
    const record = orch.state.task(task.id)
    const state = String(record.status)
    if ([BLOCKED, RUNNING, SPLIT, CI_PENDING].includes(state)) console.log(`${state.padEnd(10)} ${task.id}: ${String(record.reason ?? "").split("\n")[0] ?? ""}`)
    else if (orch.waitingForApproval(task).length > 0)
      console.log(`${"WAITING".padEnd(10)} ${task.id}: specification not approved (${orch.waitingForApproval(task).join(", ")})`)
  }
  for (const [id, ref] of stale(orch.root, orch.tasks, orch.state)) console.log(`${"STALE".padEnd(10)} ${id}: ${ref} changed after the task was accepted`)
  const next = orch.nextTask()
  console.log(`next: ${next ? `${next.id} ${next.title}` : "-"}`)
  return 0
}

/**
 * Where the project stands, as JSON for the project panel in OpenCode's terminal (HX-14): the planning stages, the
 * backlog's tasks by status, what is running and at which ladder step, the next task and what was spent so far. The
 * figures come from the same records as `status` and the same sums as `status --cost`.
 */
export function statusJson(orch: Orchestrator) {
  const tasks = Object.values(orch.tasks)
  const counts = Object.fromEntries(
    [...new Set(tasks.map((task) => orch.state.status(task.id)))].sort().map((key) => [key, tasks.filter((task) => orch.state.status(task.id) === key).length]),
  )
  const running = orch.order().flatMap((task) => {
    const record = orch.state.task(task.id)
    if (record.status !== RUNNING) return []
    const ladder = orch.eng.ladder(task)
    return [{ id: task.id, title: task.title, step: String(ladder[record.attempts]?.mode ?? ""), attempt: record.attempts + 1, of: ladder.length }]
  })
  const next = orch.nextTask()
  // The cost as `status --cost` writes it, which rounds half to even.
  const spent = total(orch.state.entries())
  console.log(
    JSON.stringify({
      stages: NAMES.map((name) => {
        const id = STAGE_IDS[name] ?? ""
        const record = orch.state.has(id) ? orch.state.task(id) : undefined
        return { name, status: record?.status ?? "NOT_STARTED", attempts: record?.attempts ?? 0 }
      }),
      tasks: { total: tasks.length, counts },
      running,
      next: next ? { id: next.id, title: next.title } : null,
      cost: spent === undefined ? null : { ...spent, cost_text: fixed(spent.cost_usd ?? 0, 2) },
      runner: orch.state.runnerPid() || null,
      // What this status is read from: a screen that shows it reads it again when one of them changes.
      files: [orch.state.path, orch.state.ledgerPath, path.join(orch.root, String(orch.cfg.backlog))],
    }),
  )
  return 0
}

export function showPrompt(orch: Orchestrator, taskId: string, mode = "") {
  const task = orch.tasks[taskId]
  if (!task) {
    console.error(`error: no task '${taskId}' in the backlog`)
    return 2
  }
  const chosen = mode || String(orch.eng.ladder(task)[0]?.mode ?? "implement")
  const text = orch.eng.ctx.build(chosen, task, { verify: orch.eng.verifyText(task) })
  console.log(text)
  console.error(
    `\n--- mode=${chosen} contract ~${estimateTokens(text)} + identity ~${estimateTokens(orch.eng.identityText)} tokens ` +
      `(budget ${orch.eng.ctx.maxTokens}) sha=${digest(text)}`,
  )
  return 0
}

export async function unblock(root: string, cfg: Record<string, unknown>, taskId: string) {
  const known = new Set([...Object.keys(await load(root, cfg)), "STAGE-1", "STAGE-2", "STAGE-3"])
  if (!known.has(taskId)) {
    console.error(`error: no task '${taskId}' in the backlog`)
    return 2
  }
  const state = new State(path.join(root, String(cfg.state_dir)))
  // The ledger entry first: it is what tells a running attempt this is intended.
  state.log("unblocked", taskId)
  state.set(taskId, { status: "PENDING", attempts: 0, reason: null, last_failure: null, history: [], checkpoint: null, handover: "", usage: null, spec_sha: null })
  console.log(`${taskId} -> PENDING`)
  return 0
}

export function identity(root: string, cfg: Record<string, unknown>, write: boolean) {
  const text = new ContextBuilder(root, cfg).identity()
  if (!write) {
    console.log(text)
    return 0
  }
  writeFileSync(path.join(root, "AGENTS.md"), text)
  console.log("AGENTS.md written from the identity template and the rules")
  return 0
}

/** `sdd-harness rules`: what differs from the approved rules, or a person's approval of them. */
export async function rulesCommand(root: string, cfg: Record<string, unknown>, action: string, by: string) {
  const info = rulesStatus(root, cfg)
  if (action === "status") {
    if (info.ok) {
      console.log(`rules approved by ${info.approved_by || "?"} on ${info.approved_at || "?"}; nothing changed since`)
      return 0
    }
    console.log(`rules that differ from what was approved:\n${describe(info.changes)}`)
    console.log("approve with: sdd-harness rules approve --by NAME")
    return 6
  }
  if (!by.trim()) {
    console.error("error: --by NAME is required: an approval carries the name of the person who gave it")
    return 2
  }
  const state = new State(path.join(root, String(cfg.state_dir)))
  const out = await approveRules(root, cfg, state, by, Boolean(state.runnerPid()))
  if (out.approved.length === 0) console.log("nothing to approve: the rules equal what was approved")
  else
    console.log(
      `${out.approved.length} rule change(s) approved by ${by.trim()}` +
        (out.queued ? " (queued in the inbox: the running harness takes it in after its current task)" : ""),
    )
  return 0
}

/**
 * The requirement, specification and decision documents a person approves, with where each stands (`documents`), or
 * the approval of the named ones, every one not yet approved when none is named (`approve`). Added by the port
 * (HX-13): gen-harness offered this on its dashboard only.
 */
export async function documentsCommand(root: string, cfg: Record<string, unknown>, action: "list" | "approve", files: string[], by: string) {
  const all = approvable(root, cfg).sort()
  if (action === "list") {
    for (const rel of all) console.log(`${isApproved(root, rel, cfg) ? "approved" : "draft   "}  ${rel}`)
    if (all.length === 0) console.log("no requirement, specification or decision document yet")
    return 0
  }
  if (!by.trim()) {
    console.error("error: --by NAME is required: an approval carries the name of the person who gave it")
    return 2
  }
  const state = new State(path.join(root, String(cfg.state_dir)))
  const out = await approve(root, cfg, state, files.length > 0 ? files : undefined, by, Boolean(state.runnerPid()))
  if (out.approved.length === 0) console.log("nothing to approve: every document named is approved already")
  else
    console.log(
      `approved by ${by.trim()}: ${out.approved.join(", ")}` +
        (out.queued ? " (queued in the inbox: the running harness takes it in after its current task)" : ""),
    )
  return 0
}

function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}

/** `sdd-harness signoff [PHASE --by NAME]`: without a phase, where every phase stands. */
export async function signoff(root: string, cfg: Record<string, unknown>, phase: number | undefined, by: string) {
  const state = new State(path.join(root, String(cfg.state_dir)))
  const tasks = await load(root, cfg)
  if (phase === undefined) {
    if (!signoffEnabled(cfg)) console.log("review.phase_signoff is off: phases do not wait for a person")
    for (const item of signoffStatus(root, cfg, tasks, state)) {
      const what = item.signed
        ? `signed off by ${item.by} on ${item.at}`
        : item.outdated
          ? "built again since its sign-off; waits for a new one"
          : item.complete
            ? "built; waits for a sign-off"
            : "not finished"
      console.log(`phase ${item.phase}: ${what}`)
    }
    return 0
  }
  if (!by.trim()) {
    console.error("error: --by NAME is required: a sign-off carries the name of the person who gave it")
    return 2
  }
  const out = await sign(root, cfg, state, tasks, phase, by, Boolean(state.runnerPid())).catch((error: unknown) => {
    if (error instanceof PlanError) return error
    throw error
  })
  if (out instanceof PlanError) {
    console.error(`error: ${out.message}`)
    return 2
  }
  console.log(`phase ${phase} signed off by ${by.trim()}${out.queued ? " (queued in the inbox: the running harness takes it in after its current task)" : ""}`)
  return 0
}
