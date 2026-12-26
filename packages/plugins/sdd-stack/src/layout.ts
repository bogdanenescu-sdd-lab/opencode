// The strict structure of the generated project: requirement -> specification file -> slice -> folders of the slice
// -> files, each with one role. Ported from gen-harness layout.py.
//
//   * A slice exists because a specification file of that name exists (`02_specs/output/<slice>.md`).
//   * Inside the managed roots every file has exactly one role: the first `layout.roles` pattern it matches
//     (`{slice}` stands for a slice, `{base_path}` for the base package as a path). A file that matches no role is
//     rejected, wherever a model put it.
//   * A task that cites a specification works in the slice of that specification.

import { readdirSync } from "node:fs"
import path from "node:path"
import type { Task } from "./backlog.js"
import { files as globFiles, isFile } from "./trace.js"
import { isMapping } from "./yaml.js"

const SLICE = "(?<slice>[A-Za-z][A-Za-z0-9_-]*)"
const TOKEN = "SLICEPLACEHOLDER"
const compiled = new Map<string, RegExp>()

export function settings(cfg: Record<string, unknown>) {
  return isMapping(cfg.layout) ? cfg.layout : {}
}

export function enforced(cfg: Record<string, unknown>) {
  const layout = settings(cfg)
  return Boolean(layout.enforce) && Array.isArray(layout.roles) && layout.roles.length > 0
}

export function roles(cfg: Record<string, unknown>) {
  const list = settings(cfg).roles
  return (Array.isArray(list) ? list : []).filter(isMapping).map((role) => [String(role.role ?? ""), String(role.pattern ?? "")] as const)
}

/** Slices that may have folders: one per specification file, plus the ones the project declares. */
export function knownSlices(root: string, cfg: Record<string, unknown>) {
  const layout = settings(cfg)
  const extra = Array.isArray(layout.extra_slices) ? layout.extra_slices.map(String) : []
  const specs = isMapping(cfg.trace) ? String(cfg.trace.specs) : ""
  const fromSpecs = layout.slices_from_specs === false ? [] : globFiles(root, specs).map((file) => path.parse(file).name)
  return [...new Set([...extra, ...fromSpecs])].sort()
}

export function managed(rel: string, cfg: Record<string, unknown>) {
  const roots = settings(cfg).managed_roots
  return (Array.isArray(roots) ? roots.map(String) : []).some((root) => rel === root || rel.startsWith(`${root.replace(/\/+$/, "")}/`))
}

/** [role, slice] of a file; role undefined = it matches no role; slice undefined = the role belongs to no slice. */
export function classify(rel: string, cfg: Record<string, unknown>): [string | undefined, string | undefined] {
  const base = basePath(cfg)
  for (const [role, pattern] of roles(cfg)) {
    const match = compile(pattern, base).exec(rel)
    if (match) return [role, match.groups?.slice]
  }
  return [undefined, undefined]
}

/** Files that do not fit: outside every role, in a slice no specification defines, or in another slice than the task's. */
export function problems(root: string, cfg: Record<string, unknown>, files: string[], task?: Task) {
  if (!enforced(cfg)) return []
  const slices = new Set(knownSlices(root, cfg))
  return files
    .filter((file) => managed(file, cfg))
    .flatMap((file) => {
      const [role, slice] = classify(file, cfg)
      if (role === undefined) return [`${file}: has no place in the project structure (no role in \`layout.roles\` matches it)`]
      if (slice !== undefined && !slices.has(slice))
        return [`${file}: slice '${slice}' is not defined by a specification (${specFolder(cfg)}/${slice}.md)`]
      if (slice !== undefined && task?.slice && slice !== task.slice)
        return [`${file}: belongs to slice '${slice}', the task works in '${task.slice}'`]
      return []
    })
}

/** The project's files as git sees them (tracked and untracked, not ignored); a plain walk outside a repository. */
export function trackedFiles(root: string) {
  const listed = Bun.spawnSync(["git", "ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, stderr: "ignore" })
  if (listed.exitCode === 0)
    return listed.stdout
      .toString()
      .split("\n")
      .filter((file) => file && isFile(path.join(root, file)))
      .sort()
  const skip = new Set([".git", "node_modules", "target", ".venv", "__pycache__"])
  const walk = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) return skip.has(entry.name) ? [] : walk(rel)
      return [rel]
    })
  return walk("").sort()
}

/** The structure problems of every file under the managed roots. */
export function scan(root: string, cfg: Record<string, unknown>) {
  return problems(
    root,
    cfg,
    trackedFiles(root).filter((file) => managed(file, cfg)),
  )
}

/** A task's place in the chain: its slice is defined by a specification, and it cites that specification. */
export function taskProblems(root: string, task: Task, cfg: Record<string, unknown>) {
  if (!enforced(cfg) || !task.slice) return []
  const undefinedSlice = knownSlices(root, cfg).includes(task.slice)
    ? []
    : [`${task.id}: slice '${task.slice}' is not defined by a specification (${specFolder(cfg)}/${task.slice}.md)`]
  const foreign = [...new Set(task.spec.map((ref) => path.parse(ref.split("#")[0] ?? "").name))].filter((name) => name !== task.slice).sort()
  const extra = settings(cfg).extra_slices
  const declared = Array.isArray(extra) && extra.map(String).includes(task.slice)
  return [
    ...undefinedSlice,
    ...(foreign.length > 0 && !declared ? [`${task.id}: works in slice '${task.slice}' but cites the specification of ${foreign.join(", ")}`] : []),
  ]
}

/** Where the files of a task go: the roles of its slice (or all roles when it has none), as patterns. */
export function forTask(cfg: Record<string, unknown>, task: Task) {
  if (!enforced(cfg)) return ""
  const base = basePath(cfg)
  return roles(cfg)
    .filter(([, pattern]) => !(pattern.includes("{slice}") && !task.slice))
    .map(([role, pattern]) => `- ${role}: ${pattern.replaceAll("{base_path}", base).replaceAll("{slice}", task.slice || "{slice}").replace(/\/{2,}/g, "/")}`)
    .join("\n")
}

/** A role pattern as a regex: `**\/` any folders, `**` anything, `*` within one name, `{slice}` one slice name. */
function compile(pattern: string, base: string) {
  const key = `${pattern}\u0000${base}`
  const cached = compiled.get(key)
  if (cached) return cached
  const text = pattern.replaceAll("{base_path}", base).replace(/\/{2,}/g, "/").replaceAll("{slice}", TOKEN)
  const out: string[] = []
  for (let index = 0; index < text.length; ) {
    if (text.startsWith(TOKEN, index)) {
      out.push(out.join("").includes("(?<slice>") ? "\\k<slice>" : SLICE)
      index += TOKEN.length
    } else if (text.startsWith("**/", index)) {
      out.push("(?:.*/)?")
      index += 3
    } else if (text.startsWith("**", index)) {
      out.push(".*")
      index += 2
    } else {
      const char = text.charAt(index)
      out.push(char === "*" ? "[^/]*" : char === "?" ? "[^/]" : char.replace(/[.+^${}()|[\]\\/-]/g, "\\$&"))
      index += 1
    }
  }
  const regex = new RegExp(`^${out.join("")}$`, "s")
  compiled.set(key, regex)
  return regex
}

function basePath(cfg: Record<string, unknown>) {
  const project = isMapping(cfg.project) ? cfg.project : {}
  return String(project.base_package || "").replaceAll(".", "/")
}

function specFolder(cfg: Record<string, unknown>) {
  return path.posix.dirname(isMapping(cfg.trace) ? String(cfg.trace.specs) : "")
}
