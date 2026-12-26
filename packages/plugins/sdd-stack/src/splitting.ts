// Split proposals: when a task keeps failing, the model may propose 2-4 smaller sequential subtasks. The proposal is
// validated mechanically (ids, scope, coverage of the parent's acceptance), turned into overlay tasks, and the merged
// backlog is validated again by the normal backlog rules before anything is committed. Ported from gen-harness
// splitting.py.

import type { Task } from "./backlog.js"
import { matches } from "./glob.js"
import { isMapping, readYaml } from "./yaml.js"

type Kid = Record<string, unknown>

/** A child is never split again; a hand-written dotted id (ABC-01.1) only when the project allows it. */
export function maySplit(task: Task, cfg: Record<string, unknown>) {
  const dotted = Boolean(section(cfg, "backlog_rules").split_dotted_ids)
  return task.splittable && !task.parent && (dotted || !task.id.includes("."))
}

/** How many of the parent's required tests each subtask brings: what it states (`min_tests`), else an even part. */
export function shares(parent: Task, kids: Kid[]) {
  const even = Math.ceil(Math.max(parent.min_tests, 1) / Math.max(kids.length, 1))
  return kids.map((kid) => (wholeNumber(kid.min_tests) ? Number(kid.min_tests) : even))
}

export async function validateProposal(parent: Task, file: string, cfg: Record<string, unknown>): Promise<string[]> {
  if (!(await Bun.file(file).exists())) return ["no proposal file written"]
  const data = await readYaml(file).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))))
  if (data instanceof Error) return [`invalid YAML: ${data.message}`]
  const kids = data.tasks ?? []
  if (!Array.isArray(kids) || !kids.every(isMapping)) return ["`tasks` must be a list of mappings"]
  const idPattern = new RegExp(String(section(cfg, "backlog_rules").id_pattern))
  const perKid = kids.flatMap((kid, index) => {
    const id = kid.id === undefined ? "None" : String(kid.id)
    const expected = `${parent.id}.${index + 1}`
    const named =
      kid.id !== expected
        ? [`task ${index + 1}: id must be ${expected}`]
        : !idPattern.test(expected)
          ? [`${expected}: id does not match the backlog id_pattern`]
          : []
    const scope = strings(kid.paths)
      .filter((item) => !(parent.paths.includes(item) || (!/[*?]/.test(item) && matches(item, parent.paths))))
      .map((item) => `${id}: path ${item} not within parent scope`)
    const required = isEmpty(kid.acceptance) || isEmpty(kid.goal) ? [`${id}: goal and acceptance required`] : []
    const covers = Array.isArray(kid.covers ?? []) && asList(kid.covers).every((item) => Number.isFinite(Number(item)))
    return [...named, ...scope, ...required, ...(covers ? [] : [`${id}: covers must be a list of numbers`])]
  })
  const count = kids.length >= 2 && kids.length <= 4 ? [] : ["proposal must contain 2-4 tasks"]
  const badNumber = kids.some((kid) => "min_tests" in kid && !(wholeNumber(kid.min_tests) && Number(kid.min_tests) >= 1))
  const total = shares(parent, kids).reduce((sum, share) => sum + share, 0)
  const tests = badNumber
    ? ["min_tests must be a whole number of at least 1"]
    : total < parent.min_tests
      ? [`the subtasks require ${total} test(s) together; the task requires ${parent.min_tests} - a split does not lower that`]
      : []
  const covered = new Set(kids.flatMap((kid) => asList(kid.covers).map(Number)))
  const missing = parent.acceptance.map((_, index) => index + 1).filter((number) => !covered.has(number))
  const coverage = missing.length > 0 ? [`parent acceptance items not covered: [${missing.join(", ")}]`] : []
  return [...count, ...perKid, ...tests, ...coverage]
}

/**
 * The overlay tasks of an accepted proposal: sequential, inheriting the parent's gates, scope rules and metadata. The
 * parent's required number of tests is kept: a subtask that runs the parent's test selector sees the tests of the
 * earlier ones, so it must reach its own share plus every earlier share; one with a selector of its own counts the
 * earlier shares on that same selector.
 */
export async function overlayChildren(parent: Task, proposal: string) {
  const kids = asList((await readYaml(proposal)).tasks).filter(isMapping)
  const stated = kids.some((kid) => "min_tests" in kid)
  const reached = new Map<string, number>()
  return kids.map((kid, index) => {
    const share = shares(parent, kids)[index] ?? 0
    const selector = typeof kid.tests === "string" ? kid.tests : parent.tests
    reached.set(selector, (reached.get(selector) ?? 0) + share)
    reached.set("", (reached.get("") ?? 0) + share)
    const sofar = reached.get(selector === parent.tests ? "" : selector) ?? 0
    // Even parts are rounded up: never above the task's own number.
    const need = stated ? sofar : Math.min(sofar, Math.max(parent.min_tests, 1))
    const previous = index > 0 ? String(kids[index - 1]?.id) : undefined
    return {
      id: kid.id,
      title: kid.title ?? kid.id,
      phase: parent.phase,
      kind: parent.kind,
      goal: kid.goal,
      acceptance: kid.acceptance,
      covers: kid.covers ?? [],
      paths: kid.paths,
      locked: parent.locked,
      spec: parent.spec,
      reqs: parent.reqs,
      gates: parent.gates,
      tests: selector,
      min_tests: need,
      deps: [...parent.deps, ...(previous ? [previous] : [])],
      parent: parent.id,
      priority: parent.priority,
      max_turns: parent.max_turns,
      splittable: false,
      ...parent.extra,
    }
  })
}

function wholeNumber(value: unknown) {
  return typeof value === "number" && Number.isInteger(value)
}

function isEmpty(value: unknown) {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function strings(value: unknown) {
  return asList(value).map(String)
}

function section(value: Record<string, unknown>, key: string) {
  const found = value[key]
  return isMapping(found) ? found : {}
}
