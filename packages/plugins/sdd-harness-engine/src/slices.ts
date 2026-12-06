// Slice-shaped tasks. A task that touches one vertical slice needs little context and cannot break another slice, so
// the backlog rules can demand it (backlog_rules.slices: enabled, roots with {slice} and {base_path}, shared_paths,
// kinds); backlog_rules.scope_limits keeps a task narrow even without slices. Ported from gen-harness slices.py.

import type { Task } from "./backlog.js"
import { staticRoot } from "./glob.js"
import { isMapping } from "./yaml.js"

export function depth(pattern: string) {
  const root = staticRoot(pattern).replace(/\/+$/, "")
  return root ? root.split("/").filter(Boolean).length : 0
}

export function problems(task: Task, cfg: Record<string, unknown>) {
  const rules = section(cfg, "backlog_rules")
  const limits = section(rules, "scope_limits")
  const slices = section(rules, "slices")
  const shared = strings(slices.shared_paths)
  const limited = strings(limits.exempt_kinds).includes(task.kind)
    ? []
    : [
        ...(limits.max_paths && task.paths.length > Number(limits.max_paths)
          ? [`${task.id}: ${task.paths.length} path entries, the limit is ${limits.max_paths} - split the task`]
          : []),
        ...broad(task, Number(limits.min_depth ?? 0), shared),
      ]
  if (!slices.enabled || !strings(slices.kinds).includes(task.kind)) return limited
  if (!task.slice) return [...limited, `${task.id}: kind ${task.kind} must name its \`slice\``]
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(task.slice)) return [...limited, `${task.id}: slice '${task.slice}' is not a plain name`]
  const basePath = String(section(cfg, "project").base_package ?? "").replaceAll(".", "/")
  const roots = strings(slices.roots).map((root) =>
    root.replaceAll("{slice}", task.slice).replaceAll("{base_path}", basePath).replace(/\/{2,}/g, "/"),
  )
  const outside = task.paths.filter((item) => ![...roots, ...shared].some((container) => inside(item, container)))
  return outside.length > 0
    ? [...limited, `${task.id}: path(s) outside slice '${task.slice}' and the shared paths: ${pyList(outside)}`]
    : limited
}

function broad(task: Task, minDepth: number, shared: string[]) {
  if (!minDepth) return []
  // Shared paths are declared on purpose and may be shallow.
  const found = task.paths.filter((item) => depth(item) < minDepth && !shared.some((container) => inside(item, container)))
  return found.length > 0 ? [`${task.id}: path(s) too broad ${pyList(found)} - name at least ${minDepth} folders`] : []
}

/** Is every file `pattern` can match inside what `container` can match? Exact for the `folder/**` patterns backlogs use. */
function inside(pattern: string, container: string) {
  if (pattern === container) return true
  const outer = staticRoot(container).replace(/\/+$/, "")
  const inner = staticRoot(pattern).replace(/\/+$/, "")
  if (!outer) return false
  if (!/[*?[]/.test(container)) return false
  return inner === outer || inner.startsWith(`${outer}/`)
}

/** A list written the way gen-harness's messages show one: ['a', 'b']. */
export function pyList(items: string[]) {
  return `[${items.map((item) => `'${item}'`).join(", ")}]`
}

function section(value: Record<string, unknown>, key: string) {
  const found = value[key]
  return isMapping(found) ? found : {}
}

function strings(value: unknown) {
  return Array.isArray(value) ? value.map(String) : []
}
