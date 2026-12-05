// What no build task may change, whatever its paths say. Ported from gen-harness protect.py.
//
//   * The workspace of the harness: the stage folders, the harness folder and the repository's own data. They are
//     written by the planning stages, by people and by the harness itself; a task that could write them could change
//     the plan it is built from, forge the evidence of another task or change the code that judges it.
//     `governance.reserved` lists them; the folders the configuration names are added. The planning stages are the
//     one exception: each writes its own stage folder.
//   * The tests of finished work (`backlog_rules.protect_tests`): a test file that already exists when a task starts
//     (or a file of `protected_test_paths`) may be changed or deleted only by the task that wrote it. New test files
//     are free.
//   * What a task may say: the backlog is written by a model and nobody approves it, so a task cannot lower the bar
//     its kind is held to, and its fields cannot leave the project or break out of a command.

import { realpathSync } from "node:fs"
import path from "node:path"
import type { Task } from "./backlog.js"
import { fnmatch, matches, staticRoot } from "./glob.js"
import { files as globFiles, splitRef } from "./trace.js"
import { isMapping } from "./yaml.js"

const WILD = /[*?[]/
/** A test selector: names, paths, globs, lists - no quote, no space. */
export const SAFE_SELECTOR = "^[A-Za-z0-9_./*?#,+!:\\[\\]-]*$"
/** A task id or a model name. */
export const SAFE_NAME = /^[A-Za-z0-9_./:@[\]-]*$/

export const STAGE_IDS = ["STAGE-1", "STAGE-2", "STAGE-3"]

export function isStage(task: { readonly id: string }) {
  return STAGE_IDS.includes(task.id)
}

/** Is this path of a task a relative path that stays in the project, also after `..` and links are resolved? */
export function inside(root: string, rel: string) {
  const normal = (rel || "").replaceAll("\\", "/")
  if (!normal || normal.startsWith("/") || normal.startsWith("~") || /^[A-Za-z]:/.test(normal) || normal.split("/").includes(".."))
    return false
  const base = real(root)
  const full = real(path.join(root, staticRoot(normal) || "."))
  return full === base || full.startsWith(base + path.sep)
}

export function testsProtected(cfg: Record<string, unknown>) {
  const rules = isMapping(cfg.backlog_rules) ? cfg.backlog_rules : {}
  const gates = isMapping(cfg.gates) ? cfg.gates : {}
  return rules.protect_tests !== false && Array.isArray(gates.test_globs) && gates.test_globs.length > 0
}

export function reserved(cfg: Record<string, unknown>) {
  const listed = list(section(cfg, "governance").reserved)
  const trace = section(cfg, "trace")
  const named = [
    path.posix.dirname(String(cfg.backlog ?? "")),
    cfg.state_dir,
    cfg.runs_dir,
    cfg.evidence_dir,
    cfg.proposals_dir,
    folder(String(trace.requirements ?? "")),
    folder(String(trace.specs ?? "")),
  ].map((item) => (item === undefined || item === null || item === "." ? "" : String(item)))
  return named.reduce(
    (out, item) => (item && !out.includes(`${item}/**`) && !matches(`${item}/x`, out) ? [...out, `${item}/**`] : out),
    listed,
  )
}

/** The changed files that lie in a reserved place. A file system may ignore case: `.Harness/` is `.harness/`. */
export function touched(changed: Iterable<string>, cfg: Record<string, unknown>) {
  const globs = reserved(cfg).map((item) => item.toLowerCase())
  return [...changed].filter((file) => matches(file.toLowerCase(), globs))
}

/** Problems of a backlog task's paths: none may reach a reserved place. */
export function taskProblems(task: Task, cfg: Record<string, unknown>) {
  if (isStage(task)) return [`${task.id}: this id is reserved for the planning stages`]
  const places = reserved(cfg)
  return task.paths.flatMap((pattern) => {
    const hit = places.find((place) => reaches(pattern, place))
    return hit
      ? [`${task.id}: path '${pattern}' reaches ${hit}, which no task may change (the harness, the planning stages and people write there)`]
      : []
  })
}

/** The files that are not of the kind of work the task is (`backlog_rules.kind_paths`). */
export function kindOutside(task: Task, files: Iterable<string>, cfg: Record<string, unknown>) {
  const globs = list(section(section(cfg, "backlog_rules"), "kind_paths")[task.kind])
  return globs.length > 0 ? [...files].filter((file) => !matches(file, globs)) : []
}

/** Was this project planned from specifications? (A hand-written backlog without any is left as it is.) */
export function hasSpecifications(root: string, cfg: Record<string, unknown>) {
  return globFiles(root, String(section(cfg, "trace").specs ?? "")).length > 0
}

/** Where a backlog task says less than the configuration demands of its kind. */
export function floorProblems(task: Task, cfg: Record<string, unknown>, root = "") {
  if (task.kind === "verify" || isStage(task)) return []
  const rules = section(cfg, "backlog_rules")
  const floor = kindFloor(cfg, task.kind)
  const missing = floor.gates.filter((gate) => !task.gates.includes(gate))
  const wrong = kindOutside(task, task.paths.map(sample), cfg)
  const free = "unspecified_kinds" in rules ? list(rules.unspecified_kinds) : ["verify"]
  const needsSpec = section(cfg, "trace").require_approved && !free.includes(task.kind) && task.spec.length === 0
  return [
    ...(missing.length > 0
      ? [`${task.id}: leaves out the gate(s) ${missing.join(", ")} of kind ${task.kind}; a task may add gates, never remove them`]
      : []),
    ...(task.min_tests < Math.trunc(Number(floor.min_tests || 0))
      ? [`${task.id}: min_tests ${task.min_tests} is below the ${floor.min_tests} its kind requires`]
      : []),
    ...(wrong.length > 0
      ? [
          `${task.id}: a ${task.kind} task writes only ${list(section(rules, "kind_paths")[task.kind]).join(", ")}; its paths reach elsewhere (${task.paths.filter((item) => wrong.includes(sample(item))).join(", ")})`,
        ]
      : []),
    ...(needsSpec && root && hasSpecifications(root, cfg)
      ? [
          `${task.id}: cites no specification; this project is built from approved specifications, so every task says which one it builds (\`spec: [file#anchor]\`)`,
        ]
      : []),
  ]
}

/** Setup work (`setup_kinds`) happens before the features: it may not depend on one or sit in a later phase. */
export function setupProblems(tasks: Record<string, Task>, cfg: Record<string, unknown>) {
  const rules = section(cfg, "backlog_rules")
  const setup = "setup_kinds" in rules ? list(rules.setup_kinds) : ["scaffold"]
  const featureKinds = "feature_kinds" in rules ? list(rules.feature_kinds) : ["implement", "integration", "ui", "test-first"]
  const features = Object.values(tasks).filter((task) => featureKinds.includes(task.kind))
  if (features.length === 0) return []
  const first = Math.min(...features.map((task) => task.phase))
  const ids = new Set(features.map((task) => task.id))
  return Object.values(tasks)
    .filter((task) => setup.includes(task.kind))
    .flatMap((task) => {
      const seen = new Set<string>()
      const todo = [...task.deps]
      while (todo.length > 0) {
        const dep = todo.pop() ?? ""
        if (seen.has(dep) || !(dep in tasks)) continue
        seen.add(dep)
        todo.push(...(tasks[dep]?.deps ?? []))
      }
      const after = [...seen].filter((id) => ids.has(id)).sort()
      if (after.length === 0 && task.phase <= first) return []
      const why = after.length > 0 ? `depends on ${after.join(", ")}` : `is in phase ${task.phase}, features start in phase ${first}`
      return [
        `${task.id}: a ${task.kind} task sets the project up before the features; this one ${why}. Build it as a feature task, under the gates of a feature`,
      ]
    })
}

/** The always-locked files a setup task may not change once they exist (except the task that wrote them, built again). */
export function installedOnce(task: Task, cfg: Record<string, unknown>, existing: string[], own: string[]) {
  const rules = section(cfg, "backlog_rules")
  if (!list(rules.always_locked_exempt_kinds).includes(task.kind) || isStage(task)) return []
  return existing.filter((file) => matches(file, list(rules.always_locked)) && !own.includes(file))
}

/** Fields of a task that would leave the project or break out of a command. */
export function textProblems(root: string, task: Task, cfg: Record<string, unknown>) {
  const named = [
    ...task.spec.map((ref) => ["spec", splitRef(ref)[0] ?? ""] as const),
    ...(["paths", "locked", "read_first"] as const).flatMap((field) => task[field].map((item) => [field, item] as const)),
  ]
  const selector = String(section(cfg, "backlog_rules").tests_pattern || SAFE_SELECTOR)
  return [
    ...named
      .filter(([, item]) => !inside(root, item))
      .map(([field, item]) => `${task.id}: ${field} '${item}' is not a path inside the project (relative, without \`..\`, not through a link that leads outside)`),
    ...(pyMatch(selector, task.tests || "")
      ? []
      : [
          `${task.id}: tests '${task.tests}' is not a test selector: it goes into the command of the tests gate, so only names, paths and glob characters are allowed (no spaces, quotes or shell characters)`,
        ]),
    ...(SAFE_NAME.test(task.model || "") ? [] : [`${task.id}: model '${task.model}' is not a model name`]),
  ]
}

/** The existing test files this task may not change: all of them, except the ones it wrote itself. */
export function earlierTests(task: Task, cfg: Record<string, unknown>, existing: string[], own: string[]) {
  if (!testsProtected(cfg) || isStage(task)) return []
  const rules = section(cfg, "backlog_rules")
  const named = rules.tests_changeable_by_name ? task.paths.filter((item) => !WILD.test(item)) : []
  const globs = [...list(section(cfg, "gates").test_globs), ...list(rules.protected_test_paths)]
  return existing.filter((file) => matches(file, globs) && !named.includes(file) && !own.includes(file))
}

/**
 * What an inbox commit may touch: the harness workspace and the rule files - the things tasks may not write. Inside
 * the workspace the state, the runs and the evidence stay the harness's own (a phase sign-off is the exception).
 * Returns a function: files of a commit -> the ones not allowed.
 */
export function inboxGuard(cfg: Record<string, unknown>) {
  const governance = section(cfg, "governance")
  const allowed = [
    ...reserved(cfg),
    ...list(governance.files),
    String(governance.lock || ".harness/rules.lock"),
    ...list(section(cfg, "git").inbox_paths),
  ].map((item) => item.toLowerCase())
  const own = [cfg.state_dir, cfg.runs_dir, cfg.evidence_dir].filter(Boolean).map((item) => `${String(item)}/**`.toLowerCase())
  const signoff = `${String(cfg.evidence_dir || "05_verify/output")}/phase-*.signoff.json`.toLowerCase()
  return (files: Iterable<string>) =>
    [...files].filter((file) => {
      const low = file.toLowerCase()
      return (matches(low, own) && !matches(low, [signoff])) || !matches(low, allowed)
    })
}

/** Can a task path pattern match something a reserved glob covers? Folder by folder, a wildcard taken at its widest. */
function reaches(pattern: string, place: string) {
  const want = place
    .toLowerCase()
    .split("/")
    .filter((item) => item !== "**")
  const normal = pattern.replaceAll("\\", "/").toLowerCase()
  const have = (normal.startsWith("./") ? normal.slice(2) : normal).split("/")
  for (const [index, segment] of want.entries()) {
    const own = have[index]
    if (own === undefined) return true // the pattern names a parent of the reserved place
    if (own === "**") return true
    if (WILD.test(segment)) return true
    if (!fnmatch(segment, own)) return false
  }
  return true
}

function kindFloor(cfg: Record<string, unknown>, kind: string) {
  const rules = section(cfg, "backlog_rules")
  const fallback = section(section(rules, "kind_defaults"), kind)
  const gates = fallback.gates ?? []
  const named = typeof gates === "string" ? list(section(rules, "gate_profiles")[gates]) : list(gates)
  const minTests = "min_tests" in fallback ? fallback.min_tests : (section(rules, "defaults").min_tests ?? 1)
  return { gates: named, min_tests: minTests }
}

/** A path the pattern matches, taken at its widest: `**` as nested folders, `*` as a name. */
function sample(pattern: string) {
  return pattern.replaceAll("**", "any/where").replaceAll("*", "any").replaceAll("?", "a")
}

/** The leading wildcard-free folder of a configured path or glob. */
function folder(item: string) {
  const root = staticRoot(item || "")
  return path.posix.extname(root) ? path.posix.dirname(root) : root
}

/** Python's re.match: the pattern must match at the start (not necessarily to the end). */
export function pyMatch(pattern: string, value: string) {
  return new RegExp(pattern.startsWith("^") ? pattern : `^(?:${pattern})`).test(value)
}

function section(value: Record<string, unknown>, key: string) {
  const found = value[key]
  return isMapping(found) ? found : {}
}

function list(value: unknown) {
  return Array.isArray(value) ? value.map(String) : []
}

/** The real path, following links, of the longest part of `file` that exists (as Python's os.path.realpath). */
function real(file: string): string {
  const absolute = path.resolve(file)
  // realpathSync fails on a path that doesn't exist; resolve its parent and keep the rest as written.
  try {
    return realpathSync(absolute)
  } catch {
    const parent = path.dirname(absolute)
    return parent === absolute ? absolute : path.join(real(parent), path.basename(absolute))
  }
}
