// The chain between the stages: requirement -> specification -> task, plus approval and staleness. Ported from
// gen-harness trace.py. Conventions (plain text, checkable):
//   * a requirement or a specification section is a heading that ends in `{#id}`;
//   * a specification covers a requirement when it mentions the requirement's id;
//   * a task covers a requirement through `reqs:` and a specification section through `spec: [file#id]`;
//   * a stage output says `Status: draft` or `Status: approved` in its first lines.

import { createHash } from "node:crypto"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import type { Task } from "./backlog.js"
import { splitLines } from "./docformat.js"
import { isMapping } from "./yaml.js"

const ANCHOR = /^#{1,6} .*\{#([A-Za-z0-9_.:-]+)\}\s*$/gm
export const STATUS = /^\s*(?:<!--\s*)?\**status\**\s*:\s*\**(draft|approved)\b/im
const HEADING = /^(#{1,6}) /

export const REQ_SPEC = "req-spec"
export const SPEC_TASK = "spec-task"
export const REQ_TASK = "req-task"
export const TASK_REQ = "task-req"
export const ALL = [REQ_SPEC, SPEC_TASK, REQ_TASK, TASK_REQ]

interface StateReader {
  has(id: string): boolean
  task(id: string): Record<string, unknown>
}

export function anchors(text: string) {
  return [...text.matchAll(ANCHOR)].map((match) => match[1] ?? "")
}

/** `approved`, `draft`, or "" when the first lines say nothing. */
export function statusOf(text: string) {
  const match = STATUS.exec(splitLines(text).slice(0, 15).join("\n"))
  return match ? (match[1] ?? "").toLowerCase() : ""
}

export function extractSection(text: string, anchor: string) {
  const lines = splitLines(text)
  const start = lines.findIndex((line) => HEADING.test(line) && line.trimEnd().endsWith(`{#${anchor}}`))
  if (start === -1) return ""
  const level = HEADING.exec(lines[start] ?? "")?.[1]?.length ?? 0
  const after = lines.slice(start + 1).findIndex((line) => {
    const match = HEADING.exec(line)
    return match !== null && (match[1]?.length ?? 0) <= level
  })
  return lines
    .slice(start, after === -1 ? lines.length : start + 1 + after)
    .join("\n")
    .trim()
}

/** Files matching a glob under the project, sorted, as gen-harness's glob.glob(recursive=True) finds them. */
export function files(root: string, pattern: string) {
  return [...new Bun.Glob(pattern).scanSync({ cwd: root, onlyFiles: true })]
    .map((file) => file.replaceAll("\\", "/"))
    .sort()
}

export function requirementIds(root: string, cfg: Record<string, unknown>) {
  return files(root, String(trace(cfg).requirements)).flatMap((file) => anchors(read(path.join(root, file))))
}

/** `relative/file.md#anchor` -> the text of that section. */
export function specSections(root: string, cfg: Record<string, unknown>) {
  return Object.fromEntries(
    files(root, String(trace(cfg).specs)).flatMap((file) => {
      const text = read(path.join(root, file))
      return anchors(text).map((anchor) => [`${file}#${anchor}`, extractSection(text, anchor)])
    }),
  )
}

/** Gaps in the chain. Nothing is checked until the project has written requirement anchors. */
export function check(root: string, tasks: Record<string, Task>, cfg: Record<string, unknown>, parts: string[] = ALL) {
  const settings = trace(cfg)
  if (settings.check_chain === false) return []
  const reqs = requirementIds(root, cfg)
  if (reqs.length === 0) return []
  const wanted = new Set(parts)
  const known = [...new Set(reqs)].sort()
  const duplicated = known.filter((id) => reqs.filter((item) => item === id).length > 1)
  const sections = Object.keys(specSections(root, cfg)).sort()
  const specText = files(root, String(settings.specs))
    .map((file) => read(path.join(root, file)))
    .join("\n")
  const taskReqs = new Set(Object.values(tasks).flatMap((task) => task.reqs))
  const cited = new Set(Object.values(tasks).flatMap((task) => task.spec))
  return [
    ...(duplicated.length > 0 ? [`requirement id(s) used more than once: ${duplicated.join(", ")}`] : []),
    ...(wanted.has(TASK_REQ)
      ? Object.values(tasks).flatMap((task) =>
          task.reqs
            .filter((id) => !known.includes(id))
            .map((id) => `${task.id}: requirement '${id}' does not exist in ${settings.requirements}`),
        )
      : []),
    ...known.flatMap((id) => [
      ...(wanted.has(REQ_SPEC) && !mentions(specText, id) ? [`requirement '${id}' is not mentioned by any specification`] : []),
      ...(wanted.has(REQ_TASK) && !taskReqs.has(id) ? [`requirement '${id}' is not covered by any task (\`reqs:\`)`] : []),
    ]),
    ...(wanted.has(SPEC_TASK)
      ? sections.filter((ref) => !cited.has(ref)).map((ref) => `specification section '${ref}' is not cited by any task (\`spec:\`)`)
      : []),
  ]
}

/** Hash of each cited section (or whole file), stored with a finished task to detect later edits. */
export function sectionHashes(root: string, refs: string[]) {
  return Object.fromEntries(
    refs.map((ref) => {
      const [file = "", anchor = ""] = splitRef(ref)
      const full = path.join(root, file)
      if (!isFile(full)) return [ref, "missing"]
      const text = read(full)
      const body = anchor ? extractSection(text, anchor) : text
      return [ref, createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16)]
    }),
  )
}

/** [task id, spec ref] for finished tasks whose cited specification changed after they were accepted. */
export function stale(root: string, tasks: Record<string, Task>, state: StateReader) {
  return Object.entries(tasks).flatMap(([id, task]) => {
    if (!state.has(id)) return []
    const record = state.task(id)
    const stored = isMapping(record.spec_sha) ? record.spec_sha : {}
    if (record.status !== "DONE" || Object.keys(stored).length === 0) return []
    const current = sectionHashes(root, task.spec)
    return task.spec.filter((ref) => ref in stored && stored[ref] !== current[ref]).map((ref) => [id, ref] as [string, string])
  })
}

/** Spec files of the task that are not approved (only when `trace.require_approved`). */
export function drafts(root: string, task: Task, cfg: Record<string, unknown>) {
  if (!trace(cfg).require_approved) return []
  return task.spec
    .map((ref) => splitRef(ref)[0] ?? "")
    .filter((file, index, all) => all.indexOf(file) === index)
    .filter((file) => isFile(path.join(root, file)) && statusOf(read(path.join(root, file))) !== "approved")
}

function mentions(text: string, id: string) {
  return new RegExp(`(?<![\\w.-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text)
}

export function splitRef(ref: string) {
  const index = ref.indexOf("#")
  return index === -1 ? [ref, ""] : [ref.slice(0, index), ref.slice(index + 1)]
}

function trace(cfg: Record<string, unknown>) {
  return isMapping(cfg.trace) ? cfg.trace : {}
}

export function read(file: string) {
  return readFileSync(file, "utf8")
}

export function isFile(file: string) {
  return existsSync(file) && statSync(file).isFile()
}
