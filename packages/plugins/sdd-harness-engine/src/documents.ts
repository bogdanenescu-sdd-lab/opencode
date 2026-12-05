// The project's documents by location: which fixed format (docformat.ts) each file must follow, the check of all of
// them, and the architecture decisions (ADRs) a task has to respect. Ported from gen-harness documents.py.
//
// An accepted ADR reaches a task's contract when the task names it (`adrs: [ADR-0001]`) or the ADR's `applies_to`
// selector matches the task (kind, slice, topic, or a path the task may write). Only its decision and consequences
// are rendered: that is what binds the work, and it keeps the contract small.

import { existsSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import type { Task } from "./backlog.js"
import * as format from "./docformat.js"
import { overlap } from "./rules.js"
import { drafts, isFile, read, requirementIds } from "./trace.js"
import { isMapping } from "./yaml.js"

const STAGE_CONTRACT = /^\d\d_[A-Za-z0-9_-]+\/CONTEXT\.md$/

export interface Adr {
  readonly file: string
  readonly id: string
  readonly title: string
  readonly status: string
  readonly requirements: unknown[]
  readonly applies_to: Record<string, unknown>
  readonly decision: string
  readonly consequences: string
}

export function adrDir(cfg: Record<string, unknown>) {
  return String(section(cfg, "documents").adr_dir || "").replace(/^\/+|\/+$/g, "")
}

/** The format a file must follow, or "" when it is not one of the project's structured documents. */
export function kindOf(rel: string, cfg: Record<string, unknown>) {
  if (!rel.endsWith(".md")) return ""
  const folder = adrDir(cfg)
  if (folder && rel.startsWith(`${folder}/`) && !rel.slice(folder.length + 1).includes("/")) return "adr"
  const trace = section(cfg, "trace")
  for (const [kind, pattern] of [["requirements", String(trace.requirements)], ["spec", String(trace.specs)]] as const)
    if (fnmatch(rel, pattern) && !rel.slice(path.posix.dirname(pattern).length + 1).includes("/")) return kind
  if (rel.startsWith(`${inputDir(cfg)}/`)) return "submission"
  if (rel === "00_adoption/output/ASSESSMENT.md") return "assessment"
  if (STAGE_CONTRACT.test(rel)) return "stage-contract"
  const rulesDir = String(section(cfg, "project").rules_dir || "").replace(/^\/+|\/+$/g, "")
  if (rulesDir && rel.startsWith(`${rulesDir}/`)) return "rule-topic"
  return ""
}

/** Format problems of one document; `text` checks that content instead of what is on disk (an edit not yet saved). */
export function checkFile(root: string, cfg: Record<string, unknown>, rel: string, ids: string[], text?: string) {
  const kind = kindOf(rel, cfg)
  const full = path.join(root, rel)
  if (!kind || (text === undefined && !isFile(full))) return []
  const content = text ?? read(full)
  if (kind === "spec") return format.checkSpec(content, rel, ids)
  const checks: Record<string, (text: string, rel: string) => string[]> = {
    adr: format.checkAdr,
    assessment: format.checkAssessment,
    requirements: format.checkRequirements,
    submission: format.checkSubmission,
    "stage-contract": format.checkStageContract,
    "rule-topic": format.checkRuleTopic,
  }
  return checks[kind]?.(content, rel) ?? []
}

/** Format problems of the project's structured documents (`only`: just these files, e.g. what a stage changed). */
export function problems(root: string, cfg: Record<string, unknown>, only?: string[]) {
  if (section(cfg, "documents").enforce === false && only === undefined) return []
  const ids = requirementIds(root, cfg)
  const chosen = only ?? markdown(root).filter((file) => kindOf(file, cfg))
  return chosen.flatMap((file) => checkFile(root, cfg, file, ids))
}

export function loadAdrs(root: string, cfg: Record<string, unknown>): Adr[] {
  const folder = adrDir(cfg)
  const base = path.join(root, folder)
  if (!folder || !existsSync(base) || !statSync(base).isDirectory()) return []
  return readdirSync(base)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => {
      const text = read(path.join(base, file))
      const parsed = format.parseAdr(text)
      // A status written any other way than the one plain line counts as none.
      const meta: Record<string, unknown> = { ...parsed.meta, status: format.adrStatus(text) }
      return {
        file: `${folder}/${file}`,
        id: "id" in meta ? format.pyStr(meta.id) : "",
        title: "title" in meta ? format.pyStr(meta.title) : "",
        status: String(meta.status),
        requirements: Array.isArray(meta.requirements) ? meta.requirements : [],
        applies_to: isMapping(meta.applies_to) ? meta.applies_to : {},
        decision: parsed.sections.Decision ?? "",
        consequences: parsed.sections.Consequences ?? "",
      }
    })
}

/** The accepted decisions that bind this task, as they go into its contract. */
export function decisionsFor(root: string, cfg: Record<string, unknown>, task: Task) {
  return loadAdrs(root, cfg)
    .filter((adr) => adr.status === "accepted" && applies(adr, task))
    .map((adr) => `### ${adr.id}: ${adr.title}\nDecision: ${adr.decision}\nConsequences: ${adr.consequences}`)
    .join("\n\n")
}

export function adrIds(root: string, cfg: Record<string, unknown>) {
  return loadAdrs(root, cfg).map((adr) => adr.id)
}

/** Files a person must approve before this task may run: its draft specifications and named decisions not accepted. */
export function waiting(root: string, task: Task, cfg: Record<string, unknown>) {
  const named =
    section(cfg, "trace").require_approved && task.adrs.length > 0
      ? loadAdrs(root, cfg)
          .filter((adr) => task.adrs.includes(adr.id) && adr.status !== "accepted")
          .map((adr) => adr.file)
      : []
  return [...drafts(root, task, cfg), ...named]
}

function applies(adr: Adr, task: Task) {
  if (task.adrs.includes(adr.id)) return true
  const selector = adr.applies_to
  const list = (key: string) => (Array.isArray(selector[key]) ? (selector[key] as unknown[]).map(String) : [])
  if (list("kinds").includes(task.kind) || (task.slice && list("slices").includes(task.slice))) return true
  if (list("topics").some((topic) => task.topics.includes(topic))) return true
  return task.paths.some((pattern) => list("paths").some((selected) => overlap(pattern, selected)))
}

function inputDir(cfg: Record<string, unknown>) {
  const out = String(section(cfg, "trace").requirements).split("*")[0]?.replace(/\/+$/, "") ?? ""
  return path.posix.join(path.posix.dirname(out), "input")
}

function markdown(root: string): string[] {
  const skip = new Set([".git", "node_modules", "target", ".venv", "__pycache__"])
  const walk = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) return skip.has(entry.name) ? [] : walk(rel)
      return entry.name.endsWith(".md") ? [rel] : []
    })
  return walk("").sort()
}

/** Python's fnmatch.fnmatchcase: `*` matches anything, `/` included. */
function fnmatch(name: string, pattern: string) {
  const regex = pattern.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")
  return new RegExp(`^${regex}$`, "s").test(name)
}

function section(value: Record<string, unknown>, key: string) {
  const found = value[key]
  return isMapping(found) ? found : {}
}
