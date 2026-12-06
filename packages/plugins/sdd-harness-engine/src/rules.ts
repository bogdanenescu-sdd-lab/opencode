// Reference rules (ICM layer 3), loaded by need instead of wholesale. Ported from gen-harness rules.py.
//
// `project.rules_file` holds the few rules every attempt needs; it goes into the identity. `project.rules_dir` holds
// topic files with a front-matter selector (kinds, paths, always, on_request); a topic is rendered into a contract only
// when the task matches it, or when the task asks for it by name (`topics: [processes]`). A topic without any selector
// never loads; validate reports it.

import { existsSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import type { Task } from "./backlog.js"
import { matches, staticRoot } from "./glob.js"
import { read } from "./trace.js"
import { isMapping, parseYaml11 } from "./yaml.js"

export interface Topic {
  readonly name: string
  readonly text: string
  readonly kinds: string[]
  readonly paths: string[]
  readonly always: boolean
  readonly onRequest: boolean
}

type TaskLike = Pick<Task, "kind" | "paths"> & { readonly topics?: string[] }

export function applies(topic: Topic, task: TaskLike) {
  if ((task.topics ?? []).includes(topic.name)) return true
  if (topic.kinds.includes(task.kind)) return true
  return task.paths.some((pattern) => topic.paths.some((selector) => overlap(pattern, selector)))
}

/** Can a task path pattern and a selector glob name the same file? Decided on the literal leading folders. */
export function overlap(pattern: string, selector: string) {
  if (!/[*?[]/.test(pattern)) return matches(pattern, [selector])
  const a = staticRoot(pattern).replace(/\/+$/, "")
  const b = staticRoot(selector).replace(/\/+$/, "")
  if (!a || !b) return true
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

export function load(root: string, cfg: Record<string, unknown>) {
  const dir = String(project(cfg).rules_dir || "")
  const folder = path.join(root, dir)
  if (!dir || !existsSync(folder) || !statSync(folder).isDirectory()) return []
  return readdirSync(folder)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => parse(file.slice(0, -3), read(path.join(folder, file))))
}

/** The standing rules: the rules file plus every topic marked `always`. */
export function alwaysText(root: string, cfg: Record<string, unknown>) {
  const file = String(project(cfg).rules_file || "")
  const full = path.join(root, file)
  const main = file && existsSync(full) && statSync(full).isFile() ? [read(full).trim()] : []
  const always = load(root, cfg)
    .filter((topic) => topic.always)
    .map((topic) => `${topic.name}:\n${topic.text}`)
  return [...main, ...always].filter(Boolean).join("\n\n")
}

export function forTask(root: string, cfg: Record<string, unknown>, task: TaskLike) {
  const roles = isMapping(cfg.roles) ? cfg.roles : {}
  const role = roles[task.kind]
  // A role always brings its topics.
  const roleTopics = isMapping(role) && Array.isArray(role.topics) ? role.topics.map(String) : []
  return load(root, cfg)
    .filter((topic) => !topic.always && (applies(topic, task) || roleTopics.includes(topic.name)))
    .map((topic) => `### ${topic.name}\n${topic.text}`)
    .join("\n\n")
}

export function names(root: string, cfg: Record<string, unknown>) {
  return load(root, cfg).map((topic) => topic.name)
}

export function problems(root: string, cfg: Record<string, unknown>) {
  return load(root, cfg)
    .filter((topic) => !(topic.always || topic.kinds.length > 0 || topic.paths.length > 0 || topic.onRequest))
    .map(
      (topic) =>
        `${project(cfg).rules_dir}/${topic.name}.md: no \`kinds\`, \`paths\`, \`always\` or \`on_request\` in its front matter - it is never loaded`,
    )
}

function parse(name: string, raw: string): Topic {
  const [meta, body] = selector(raw)
  const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : [])
  return {
    name,
    text: body.trim(),
    kinds: list(meta.kinds),
    paths: list(meta.paths),
    always: Boolean(meta.always),
    onRequest: Boolean(meta.on_request),
  }
}

/** gen-harness's topic header: unlike other documents, a header that does not parse is an error, not ignored. */
function selector(raw: string): [Record<string, unknown>, string] {
  if (!raw.startsWith("---")) return [{}, raw]
  const index = raw.indexOf("\n---", 3)
  if (index === -1) return [{}, raw]
  const meta = parseYaml11(raw.slice(3, index)) ?? {}
  return [isMapping(meta) ? meta : {}, raw.slice(index + 4).replace(/^-+/, "").replace(/^\n+/, "")]
}

function project(cfg: Record<string, unknown>) {
  return isMapping(cfg.project) ? cfg.project : {}
}
