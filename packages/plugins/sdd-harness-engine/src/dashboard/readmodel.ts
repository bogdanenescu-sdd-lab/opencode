// The read model behind `sdd-harness ui`: what the project looks like right now, assembled from the same plain files a
// run writes (backlog, state.json, the ledger, the run folders). Nothing here writes, locks or runs anything, so the
// dashboard can stay open next to a running harness. Ported from gen-harness dashboard.py (HX-15); the page reads
// these shapes as they are, so the keys keep gen-harness's names.
//
//   snapshot  the five stages, the counters, the current run, token use
//   events    the ledger from a given line on (the live feed)
//   cost      token use and cost by task, kind, ladder step and model

import { existsSync } from "node:fs"
import path from "node:path"
import { load, type Task, topoOrder, validate } from "../backlog.js"
import { add, FIELDS, tokens, type Usage } from "../costs.js"
import { waiting } from "../documents.js"
import { BLOCKED, CI_PENDING, DONE, PENDING, RUNNING, SPLIT, State } from "../state.js"
import { anchors, files, read, stale, statusOf } from "../trace.js"
import { engineId } from "../version.js"
import { isMapping } from "../yaml.js"

export const WAITING = "WAITING"
export const STALE = "STALE"
const ORDER = [RUNNING, CI_PENDING, BLOCKED, WAITING, STALE, SPLIT, PENDING, DONE]

type Config = Record<string, unknown>

/** Everything the main page shows, in one consistent read. */
export async function snapshot(root: string, cfg: Config) {
  const state = stateOf(root, cfg)
  const loaded = await loadBacklog(root, cfg)
  const staleIds = new Set(stale(root, loaded.tasks, state).map(([id]) => id))
  const ladders = section(cfg, "ladder")
  const depth = new Map<string, number>()
  const shown = new Map<string, string>()
  const totals = { usage: undefined as Usage | undefined }
  const rows = loaded.ordered.map((task) => {
    const record: Record<string, unknown> = state.has(task.id) ? { ...state.task(task.id) } : { status: PENDING, attempts: 0 }
    const status = String(record.status ?? PENDING)
    const drafts = status === PENDING ? waiting(root, task, cfg) : []
    const visible = status === PENDING && drafts.length > 0 ? WAITING : status === DONE && staleIds.has(task.id) ? STALE : status
    shown.set(task.id, visible)
    depth.set(task.id, 1 + Math.max(-1, ...task.deps.filter((dep) => depth.has(dep)).map((dep) => depth.get(dep) ?? 0)))
    const usage = isMapping(record.usage) ? (record.usage as Usage) : {}
    if (Object.keys(usage).length > 0)
      totals.usage = Object.fromEntries(FIELDS.map((field) => [field, (totals.usage?.[field] ?? 0) + (usage[field] ?? 0)]))
    const reason = String(record.reason ?? "").split(/\r\n|\r|\n/)
    const ladder = ladders[task.kind] ?? ladders.default
    return {
      id: task.id,
      title: task.title,
      kind: task.kind,
      phase: task.phase,
      slice: task.slice,
      deps: task.deps,
      parent: task.parent,
      status: visible,
      attempts: Number(record.attempts ?? 0),
      layer: depth.get(task.id) ?? 0,
      ladder: Array.isArray(ladder) ? ladder.length : 0,
      commit: String(record.commit ?? "").slice(0, 10),
      reason: reason[0] && (visible === BLOCKED || visible === SPLIT) ? Array.from(reason[0]).slice(0, 240).join("") : "",
      waiting_for: drafts,
      flaky: Array.isArray(record.flaky) ? record.flaky : [],
      updated_at: String(record.updated_at ?? ""),
      tokens: tokens(usage),
      cost_usd: round(usage.cost_usd ?? 0, 4),
    }
  })
  const countOf = (members: typeof rows) => Object.fromEntries(ORDER.map((status) => [status, members.filter((row) => row.status === status).length]))
  const phases = [...new Set(rows.map((row) => row.phase))]
    .sort((a, b) => a - b)
    .map((phase) => {
      const members = rows.filter((row) => row.phase === phase)
      // Object.assign keeps the counts' index type, which a spread would drop.
      return Object.assign({ phase, total: members.length }, countOf(members))
    })
  const pid = state.runnerPid()
  const current = rows.find((row) => row.status === RUNNING)?.id ?? ""
  const stageRun = ["STAGE-1", "STAGE-2", "STAGE-3"].find((id) => state.has(id) && state.task(id).status === RUNNING) ?? ""
  const project = section(cfg, "project")
  const model = section(cfg, "model")
  const usage = totals.usage ?? {}
  return {
    project: {
      name: String(project.name ?? ""),
      profile: String(cfg.profile ?? ""),
      root,
      adapter: model.adapter,
      model: model.name,
      engine: engineId(),
      sandbox: section(cfg, "sandbox").command ? "on" : "off",
      isolation: String(section(cfg, "isolation").mode ?? "worktree"),
    },
    run: { active: pid > 0, pid, task: current || stageRun },
    counts: countOf(rows),
    total: rows.length,
    phases,
    tasks: rows,
    stages: stages(root, cfg, loaded.ordered, shown, loaded.problems, state),
    usage: Object.assign(Object.fromEntries(FIELDS.map((field) => [field, usage[field] ?? 0])), { tokens: tokens(usage) }),
    budget: section(cfg, "budget"),
    ledger: { problems: state.verifyChain().slice(0, 5) },
    orphans: state.orphans(loaded.tasks).slice(0, 20),
  }
}

/** Ledger entries from line `after` on (at most the last `limit`), with `next` to continue from. */
export function events(root: string, cfg: Config, after = 0, limit = 400) {
  const entries = stateOf(root, cfg).entries()
  const start = after < entries.length ? Math.max(after, entries.length - limit) : entries.length
  return {
    next: entries.length,
    events: entries.slice(start).map((entry, index) => {
      const { prev: _prev, toolchain: _toolchain, gate_commands: _commands, ...shown } = entry
      return Object.assign(shown, { line: start + index + 1 })
    }),
  }
}

/** Token use and cost grouped four ways, from the ledger's attempt entries. */
export async function cost(root: string, cfg: Config) {
  const tasks = (await loadBacklog(root, cfg)).tasks
  const groups: Record<string, Record<string, Usage>> = { task: {}, kind: {}, step: {}, model: {} }
  for (const entry of stateOf(root, cfg).entries()) {
    const usage = isMapping(entry.usage) ? (entry.usage as Usage) : {}
    // Steps without a model (verify) have nothing to show here.
    if (entry.event !== "attempt" || !Object.values(usage).some(Boolean)) continue
    const id = String(entry.task || "?")
    const keys: Record<string, string> = {
      task: id,
      kind: tasks[id]?.kind ?? "(other)",
      step: String(entry.mode ?? "?"),
      model: String(entry.model || "?"),
    }
    for (const [group, key] of Object.entries(keys)) {
      const table = groups[group] ?? {}
      table[key] = add(table[key], usage)
      groups[group] = table
    }
  }
  return Object.fromEntries(
    Object.entries(groups).map(([group, table]) => [
      group,
      Object.entries(table)
        .map(([key, usage]) => ({ key, ...usage, tokens: tokens(usage) }))
        .sort((a, b) => (b.cost_usd ?? 0) - (a.cost_usd ?? 0) || b.tokens - a.tokens || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    ]),
  )
}

/** The five workspace stages as a pipeline: what each holds and how far it is. */
function stages(root: string, cfg: Config, ordered: Task[], shown: Map<string, string>, problems: string[], state: State) {
  const trace = section(cfg, "trace")
  const reqs = documents(root, String(trace.requirements))
  const specs = documents(root, String(trace.specs))
  const build = ordered.filter((task) => task.kind !== "verify")
  const verify = ordered.filter((task) => task.kind === "verify")
  const done = (tasks: Task[]) => tasks.filter((task) => shown.get(task.id) === DONE).length
  const running = (id: string) => state.has(id) && state.task(id).status === RUNNING
  const runningAny = (tasks: Task[]) => tasks.some((task) => shown.get(task.id) === RUNNING)
  const evidence = String(cfg.evidence_dir ?? "")
  const records = evidence && existsSync(path.join(root, evidence)) ? files(root, `${evidence}/*.json`).length : 0
  return [
    {
      key: "requirements",
      title: "Requirements",
      state: stageState(reqs.approved, reqs.total, 0, running("STAGE-1"), true),
      headline: `${reqs.sections} requirement(s)`,
      detail: `${reqs.approved}/${reqs.total} file(s) approved`,
      files: reqs.files,
    },
    {
      key: "specs",
      title: "Specifications",
      state: stageState(specs.approved, specs.total, 0, running("STAGE-2"), true),
      headline: `${specs.sections} section(s)`,
      detail: `${specs.approved}/${specs.total} file(s) approved`,
      files: specs.files,
    },
    {
      key: "backlog",
      title: "Backlog",
      state: stageState(ordered.length, ordered.length, problems.length, running("STAGE-3")),
      headline: `${ordered.length} task(s)`,
      detail: problems.length > 0 ? `${problems.length} problem(s)` : "valid",
      problems: problems.slice(0, 20),
    },
    {
      key: "build",
      title: "Build",
      headline: `${done(build)}/${build.length} task(s) done`,
      state: stageState(done(build), build.length, 0, runningAny(build)),
      detail: `${build.filter((task) => shown.get(task.id) === BLOCKED).length} blocked`,
    },
    {
      key: "verify",
      title: "Verify",
      headline: `${done(verify)}/${verify.length} phase gate(s)`,
      state: stageState(done(verify), verify.length, 0, runningAny(verify)),
      detail: `${records} evidence record(s)`,
    },
  ]
}

function documents(root: string, pattern: string) {
  const found = files(root, pattern).map((file) => {
    const text = read(path.join(root, file))
    return { file, status: statusOf(text) || "no status", sections: anchors(text).length }
  })
  return {
    files: found,
    approved: found.filter((doc) => doc.status === "approved").length,
    total: found.length,
    sections: found.reduce((sum, doc) => sum + doc.sections, 0),
  }
}

function stageState(done: number, total: number, problems = 0, running = false, documents = false) {
  if (problems) return "problem"
  if (running) return "running"
  if (total && done === total) return "done"
  // Written, and nobody has approved anything yet.
  if (documents && total && !done) return "drafted"
  return done ? "partial" : "empty"
}

/** The tasks in run order and the backlog's problems. A backlog that does not load is a problem, not a crash. */
async function loadBacklog(root: string, cfg: Config) {
  try {
    const tasks = await load(root, cfg)
    const problems = await validate(root, tasks, cfg)
    const ordered = problems.some((problem) => problem.includes("cycle")) ? Object.values(tasks) : topoOrder(tasks)
    return { tasks, ordered, problems }
  } catch (error) {
    return { tasks: {} as Record<string, Task>, ordered: [] as Task[], problems: [error instanceof Error ? error.message : String(error)] }
  }
}

function stateOf(root: string, cfg: Config) {
  return new State(path.join(root, String(cfg.state_dir)))
}

function section(cfg: Config, key: string): Record<string, unknown> {
  const value = cfg[key]
  return isMapping(value) ? value : {}
}

/** Python's round(): halves go to the even neighbour, so the figures match gen-harness's. */
function round(value: number, digits: number) {
  const scale = 10 ** digits
  const scaled = value * scale
  const floor = Math.floor(scaled)
  const half = scaled - floor === 0.5
  return (half ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(scaled)) / scale
}
