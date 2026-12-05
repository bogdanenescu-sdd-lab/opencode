// Backlog loading, validation and deterministic ordering. The backlog is a DAG of small tasks; the order is
// topological, ties broken by (phase, priority, position in the file). Ported from gen-harness backlog.py.
//
// validate() runs every check of gen-harness's, in its order.

import path from "node:path"
import { BUILTIN_GATES } from "./config.js"
import { adrDir, adrIds } from "./documents.js"
import { matches } from "./glob.js"
import { taskProblems as layoutProblems } from "./layout.js"
import { floorProblems, setupProblems, taskProblems as reservedProblems, textProblems } from "./protect.js"
import { names as topicNames } from "./rules.js"
import { problems as sliceProblems } from "./slices.js"
import { isMapping, readYaml } from "./yaml.js"

export class BacklogError extends Error {}

export interface Task {
  id: string
  title: string
  phase: number
  kind: string
  goal: string
  deps: string[]
  spec: string[]
  reqs: string[]
  paths: string[]
  locked: string[]
  read_first: string[]
  acceptance: string[]
  gates: string[]
  tests: string
  min_tests: number
  expect: string
  max_turns: number
  priority: number
  splittable: boolean
  require_headings: string[]
  parent: string | null
  covers: number[]
  slice: string
  model: string
  topics: string[]
  adrs: string[]
  position: number
  extra: Record<string, unknown>
}

const REQUIRED = ["id", "title", "phase", "kind", "goal"] as const
const DEFAULTS = {
  deps: [],
  spec: [],
  reqs: [],
  paths: [],
  locked: [],
  read_first: [],
  acceptance: [],
  gates: [],
  tests: "",
  min_tests: 1,
  expect: "green",
  max_turns: 40,
  priority: 50,
  splittable: true,
  require_headings: [],
  parent: null,
  covers: [],
  slice: "",
  model: "",
  topics: [],
  adrs: [],
}
const FIELDS = new Set<string>([...REQUIRED, ...Object.keys(DEFAULTS), "position"])

export function sortKey(task: Task) {
  return [task.phase, task.priority, task.position, task.id] as const
}

/** Tasks of the backlog file plus the accepted split subtasks of the overlay. */
export async function load(root: string, cfg: Record<string, unknown>) {
  const rules = section(cfg, "backlog_rules")
  const data = await readYaml(path.join(root, String(cfg.backlog)))
  const overlay = typeof cfg.overlay === "string" && cfg.overlay ? path.join(root, cfg.overlay) : ""
  const overlaid = overlay && (await Bun.file(overlay).exists()) ? list((await readYaml(overlay)).tasks) : []
  const defaults = { ...section(rules, "defaults"), ...section(data, "defaults") }
  const profiles = { ...section(rules, "gate_profiles"), ...section(data, "gate_profiles") }
  const kindDefaults = { ...section(rules, "kind_defaults"), ...section(data, "kind_defaults") }
  const extraFields = new Set(strings(rules.extra_fields))
  const exempt = strings(rules.always_locked_exempt_kinds)
  const always = strings(rules.always_locked)

  return [...list(data.tasks), ...overlaid].reduce<Record<string, Task>>((tasks, raw, position) => {
    const entry = isMapping(raw) ? raw : {}
    const kind = String(entry.kind ?? defaults.kind ?? "implement")
    const merged: Record<string, unknown> = { ...defaults, ...section(kindDefaults, kind), ...entry, kind: entry.kind ?? kind }
    const gates = merged.gates
    if (typeof gates === "string") {
      if (!(gates in profiles)) throw new BacklogError(`${show(entry.id)}: unknown gate profile '${gates}'`)
      merged.gates = list(profiles[gates]).map(String)
    }
    const extra = Object.fromEntries(Object.entries(merged).filter(([key]) => extraFields.has(key)))
    const own = Object.fromEntries(Object.entries(merged).filter(([key]) => !extraFields.has(key)))
    // `position` is accepted and then replaced by the task's place in the file, as gen-harness does.
    const unknown = Object.keys(own).filter((key) => !FIELDS.has(key)).sort()
    if (unknown.length > 0)
      throw new BacklogError(
        `${show(entry.id)}: unknown fields [${unknown.map((key) => `'${key}'`).join(", ")}] (project-specific fields go to backlog_rules.extra_fields)`,
      )
    const missing = REQUIRED.filter((key) => !(key in own))
    if (missing.length > 0) throw new BacklogError(`${show(entry.id)}: missing field(s) ${missing.join(", ")}`)
    const task = toTask(own, position, extra)
    if (task.id in tasks) throw new BacklogError(`duplicate task id ${task.id}`)
    // Files every task must leave alone (architecture tests, boundary configuration).
    if (!exempt.includes(task.kind)) task.locked = [...task.locked, ...always.filter((item) => !task.locked.includes(item))]
    return { ...tasks, [task.id]: task }
  }, {})
}

/** Every problem of the backlog (an empty list means it is valid). */
export async function validate(root: string, tasks: Record<string, Task>, cfg: Record<string, unknown>) {
  const rules = section(cfg, "backlog_rules")
  const gates = section(cfg, "gates")
  const idPattern = new RegExp(String(rules.id_pattern))
  const kinds = new Set(strings(rules.kinds))
  const reporter = String(section(gates, "reporter").type ?? "none")
  const known = new Set([...BUILTIN_GATES, ...Object.keys(section(gates, "commands")), ...strings(gates.plugin_gates)])
  const required = section(rules, "required_gates")
  const anchors = rules.check_spec_anchors !== false

  const perTask = await Promise.all(
    Object.values(tasks).map(async (task) => [
      ...(idPattern.test(task.id) ? [] : [`${task.id}: id does not match ${rules.id_pattern}`]),
      ...(kinds.has(task.kind) ? [] : [`${task.id}: unknown kind ${task.kind}`]),
      ...(task.expect === "green" || task.expect === "red" ? [] : [`${task.id}: expect must be green|red`]),
      ...(task.kind === "test-first" && task.expect !== "red" ? [`${task.id}: test-first tasks must expect red`] : []),
      ...(task.kind !== "verify" && task.paths.length === 0 ? [`${task.id}: no allowed paths`] : []),
      ...(task.gates.length === 0 ? [`${task.id}: no gates - a task without gates can never be accepted`] : []),
      ...(task.kind !== "verify" && !task.gates.includes("scope") ? [`${task.id}: the 'scope' gate is mandatory`] : []),
      ...(reporter !== "none" &&
      ["implement", "integration", "ui"].includes(task.kind) &&
      task.gates.includes("tests") &&
      task.min_tests >= 1 &&
      !task.tests.trim()
        ? [`${task.id}: gate 'tests' needs a \`tests:\` selector (min_tests=${task.min_tests})`]
        : []),
      ...(String(task.goal).trim() ? [] : [`${task.id}: empty goal`]),
      ...(!["verify", "doc"].includes(task.kind) && task.acceptance.length === 0 ? [`${task.id}: no acceptance criteria`] : []),
      ...task.deps.filter((dep) => !(dep in tasks)).map((dep) => `${task.id}: unknown dependency ${dep}`),
      ...(await Promise.all(task.spec.map((ref) => specProblems(root, task.id, ref, anchors)))).flat(),
      ...overlap(task),
      ...(task.kind !== "verify" && !task.gates.includes("locked") && (task.locked.length > 0 || locksTests(task, tasks, rules))
        ? [`${task.id}: has locked files but no \`locked\` gate - nothing would enforce them`]
        : []),
      ...strings(required[task.kind])
        .filter((gate) => !task.gates.includes(gate))
        .map((gate) => `${task.id}: kind ${task.kind} requires the gate '${gate}'`),
      ...reservedProblems(task, cfg),
      ...textProblems(root, task, cfg),
      ...floorProblems(task, cfg, root),
      ...sliceProblems(task, cfg),
      ...layoutProblems(root, task, cfg),
      ...decisionProblems(root, task, cfg),
      ...topicProblems(root, task, cfg),
      ...task.gates
        .filter((gate) => !known.has(gate))
        .map((gate) => `${task.id}: gate '${gate}' is neither built in, a command nor a plugin gate`),
    ]),
  )
  const cycle = cycleProblem(tasks)
  return [...perTask.flat(), ...setupProblems(tasks, cfg), ...(cycle ? [cycle] : [])]
}

/** Test files written by the test-first tasks this task depends on: they are its specification and stay locked. */
export function inheritedLocks(task: Task, tasks: Record<string, Task>, cfg: Record<string, unknown>, commitFiles: (id: string) => string[]) {
  if (section(cfg, "backlog_rules").auto_lock_tests === false) return []
  const globs = strings(section(cfg, "gates").test_globs)
  return task.deps
    .filter((dep) => tasks[dep]?.kind === "test-first")
    .flatMap((dep) => commitFiles(dep).filter((file) => matches(file, globs)))
    .filter((file, index, all) => all.indexOf(file) === index)
}

export function topoOrder(tasks: Record<string, Task>) {
  const indegree = new Map(Object.keys(tasks).map((id) => [id, 0]))
  const children = new Map<string, string[]>(Object.keys(tasks).map((id) => [id, []]))
  for (const task of Object.values(tasks))
    for (const dep of task.deps.filter((item) => item in tasks)) {
      indegree.set(task.id, (indegree.get(task.id) ?? 0) + 1)
      children.get(dep)?.push(task.id)
    }
  const ready = Object.values(tasks).filter((task) => indegree.get(task.id) === 0)
  const out: Task[] = []
  while (ready.length > 0) {
    ready.sort(byKey)
    const current = ready.shift()
    if (!current) break
    out.push(current)
    for (const child of children.get(current.id) ?? []) {
      indegree.set(child, (indegree.get(child) ?? 0) - 1)
      const found = tasks[child]
      if (indegree.get(child) === 0 && found) ready.push(found)
    }
  }
  if (out.length !== Object.keys(tasks).length) {
    const cyclic = [...indegree].filter(([, count]) => count > 0).map(([id]) => id).sort()
    throw new BacklogError(`dependency cycle among: [${cyclic.map((id) => `'${id}'`).join(", ")}]`)
  }
  return out
}

/** The one place where a task's YAML fields become a typed task; absent fields take gen-harness's defaults. */
function toTask(fields: Record<string, unknown>, position: number, extra: Record<string, unknown>): Task {
  const has = (key: string) => key in fields && fields[key] !== undefined
  const text = (key: keyof typeof DEFAULTS & string, fallback: string) => (has(key) ? String(fields[key]) : fallback)
  const number = (key: string, fallback: number) => (has(key) ? Number(fields[key]) : fallback)
  const texts = (key: string) => strings(fields[key])
  return {
    id: String(fields.id),
    title: String(fields.title),
    phase: Number(fields.phase),
    kind: String(fields.kind),
    goal: String(fields.goal ?? ""),
    deps: texts("deps"),
    spec: texts("spec"),
    reqs: texts("reqs"),
    paths: texts("paths"),
    locked: texts("locked"),
    read_first: texts("read_first"),
    acceptance: texts("acceptance"),
    gates: texts("gates"),
    tests: text("tests", DEFAULTS.tests),
    min_tests: number("min_tests", DEFAULTS.min_tests),
    expect: text("expect", DEFAULTS.expect),
    max_turns: number("max_turns", DEFAULTS.max_turns),
    priority: number("priority", DEFAULTS.priority),
    splittable: has("splittable") ? Boolean(fields.splittable) : DEFAULTS.splittable,
    require_headings: texts("require_headings"),
    parent: has("parent") && fields.parent !== null ? String(fields.parent) : null,
    covers: list(fields.covers).map(Number),
    slice: text("slice", DEFAULTS.slice),
    model: text("model", DEFAULTS.model),
    topics: texts("topics"),
    adrs: texts("adrs"),
    position,
    extra,
  }
}

function decisionProblems(root: string, task: Task, cfg: Record<string, unknown>) {
  if (task.adrs.length === 0) return []
  const known = adrIds(root, cfg)
  return task.adrs.filter((id) => !known.includes(id)).map((id) => `${task.id}: decision '${id}' has no file in ${adrDir(cfg)}`)
}

function topicProblems(root: string, task: Task, cfg: Record<string, unknown>) {
  if (task.topics.length === 0) return []
  const known = topicNames(root, cfg)
  const folder = section(cfg, "project").rules_dir
  return task.topics.filter((topic) => !known.includes(topic)).map((topic) => `${task.id}: topic '${topic}' has no file ${folder}/${topic}.md`)
}

function cycleProblem(tasks: Record<string, Task>) {
  // topoOrder reports a cycle by throwing; here it is one problem among the others.
  try {
    topoOrder(tasks)
    return ""
  } catch (error) {
    if (error instanceof BacklogError) return error.message
    throw error
  }
}

function locksTests(task: Task, tasks: Record<string, Task>, rules: Record<string, unknown>) {
  return rules.auto_lock_tests !== false && task.deps.some((dep) => tasks[dep]?.kind === "test-first")
}

function overlap(task: Task) {
  const both = task.locked.filter((item) => task.paths.includes(item))
  return both.length > 0 ? [`${task.id}: paths both allowed and locked: [${both.map((item) => `'${item}'`).join(", ")}]`] : []
}

async function specProblems(root: string, id: string, ref: string, anchors: boolean) {
  const [file = "", anchor = ""] = ref.split(/#(.*)/s)
  const full = Bun.file(path.join(root, file))
  if (!(await full.exists())) return [`${id}: spec file missing ${file}`]
  if (!anchor || !anchors) return []
  const heading = new RegExp(`^#{1,6} .*\\{#${anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\}\\s*$`, "m")
  return heading.test(await full.text()) ? [] : [`${id}: anchor {#${anchor}} not found in ${file}`]
}

function byKey(left: Task, right: Task) {
  const a = sortKey(left)
  const b = sortKey(right)
  for (const index of [0, 1, 2, 3] as const) {
    const x = a[index]
    const y = b[index]
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

function show(value: unknown) {
  return value === undefined || value === null ? "None" : String(value)
}

function section(value: Record<string, unknown>, key: string) {
  const found = value[key]
  return isMapping(found) ? found : {}
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function strings(value: unknown) {
  return list(value).map(String)
}

/**
 * Can this project run as it is now? Problems of its configuration and backlog ([] = it can). Used before an inbox
 * commit is kept: one that breaks either is set aside instead of stopping the run.
 */
export async function projectProblems(root: string, configFile?: string) {
  // The configuration module loads this one; it is imported here only when needed.
  const { loadConfig } = await import("./config.js")
  try {
    const cfg = await loadConfig(root, { configFile })
    return await validate(root, await load(root, cfg), cfg)
  } catch (error) {
    // Whatever stops the project from loading is the answer, not a crash of the caller.
    return [error instanceof Error ? error.message : String(error)]
  }
}

/** A task made in code (a planning stage), with gen-harness's defaults for every field not given. */
export function newTask(fields: Pick<Task, "id" | "title" | "phase" | "kind" | "goal"> & Partial<Task>): Task {
  return { ...structuredClone(DEFAULTS), position: 0, extra: {}, ...fields }
}
