// Rules do not drift: what tells a model how to work, and what decides whether its work is accepted, changes only
// with a person's explicit approval. Ported from gen-harness governance.py.
//
// Governed are the reference rules and templates, the project's configuration and contract overrides
// (`governance.files`), the rule-bearing part of the effective configuration (gates, backlog rules, ladder, structure,
// formats: a changed stack profile counts too), the engine's own contract templates and code (a new engine version
// needs approval), and an engine copied into the project. Their fingerprints are kept in a lock file committed with
// the name of the person who approved them.
//
//   * A run starts only when the current fingerprints equal the lock. Otherwise it asks on a terminal, or stops with
//     exit code 6; the approval is `sdd-harness rules approve --by NAME`.
//   * A run checks again after it applied the inbox, so rules that arrive while it works stop it before the next task.
//   * No task may change a governed file: the scope gate refuses it whatever the task's paths say.
//   * Switching the approval off (`governance.enforce: false`) is a rule change like any other.
//
// governance config: enforce, files (globs), lock (path of the lock file).

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { ENGINE_CONTRACTS } from "./context.js"
import { matches } from "./glob.js"
import { pyDumps } from "./pyjson.js"
import { now } from "./state.js"
import { engineId } from "./version.js"
import { isMapping } from "./yaml.js"

export const RULE_SECTIONS = [
  "gates",
  "backlog_rules",
  "ladder",
  "layout",
  "documents",
  "trace",
  "catalog",
  "sandbox",
  "isolation",
  "governance",
  "roles",
  "model_verify",
  "context",
  "contracts_dir",
  "review",
]
export const CONFIG = "(effective rule configuration)"
export const CONTRACTS = "(engine contract templates)"
export const ENGINE = "(engine copied into the project)"
export const CODE = "(engine code)"
export const DEFAULT_LOCK = ".harness/rules.lock"
/** An engine copied into the project (adoption): the code that judges the project is a rule too. */
export const COPIED_ENGINE = ".harness/engine"
const ENGINE_CODE = import.meta.dir
const SKIPPED = new Set([".git", "node_modules", "target", ".venv", "__pycache__"])

export type Change = { file: string; change: string }

export function settings(cfg: Record<string, unknown>) {
  return isMapping(cfg.governance) ? cfg.governance : {}
}

export function enforced(cfg: Record<string, unknown>) {
  return settings(cfg).enforce !== false
}

export function lockPath(cfg: Record<string, unknown>) {
  return String(settings(cfg).lock || DEFAULT_LOCK)
}

function files(cfg: Record<string, unknown>) {
  const list = settings(cfg).files
  return Array.isArray(list) ? list.map(String) : []
}

export function patterns(cfg: Record<string, unknown>) {
  return [...files(cfg), lockPath(cfg)]
}

export function governed(rel: string, cfg: Record<string, unknown>) {
  return enforced(cfg) && matches(rel, patterns(cfg))
}

/** `file -> hash` of every governed file, plus the rule configuration and the engine's contracts and code. */
export function fingerprints(root: string, cfg: Record<string, unknown>) {
  const out: Record<string, string> = {}
  const lock = lockPath(cfg)
  for (const rel of walk(root)) if (rel !== lock && matches(rel, files(cfg))) out[rel] = sha(readFileSync(path.join(root, rel)))
  const project = isMapping(cfg.project) ? cfg.project : {}
  const rules: Record<string, unknown> = Object.fromEntries(RULE_SECTIONS.map((key) => [key, cfg[key] ?? null]))
  rules.project_rules = Object.fromEntries(["rules_file", "rules_dir", "base_package", "vars"].map((key) => [key, project[key] ?? null]))
  out[CONFIG] = sha(Buffer.from(pyDumps(rules, { sortKeys: true })))
  out[CONTRACTS] = treeSha(ENGINE_CONTRACTS)
  out[CODE] = engineSha(ENGINE_CODE)
  const copied = path.join(root, COPIED_ENGINE)
  if (existsSync(copied) && statSync(copied).isDirectory()) out[ENGINE] = engineSha(copied)
  return out
}

export function readLock(root: string, cfg: Record<string, unknown>) {
  return lockAt(root, lockPath(cfg))
}

/** What differs from the approved rules: change = added | changed | removed | never approved. */
export function changes(root: string, cfg: Record<string, unknown>): Change[] {
  const lock = Object.keys(readLock(root, cfg)).length > 0 ? readLock(root, cfg) : lockAt(root, DEFAULT_LOCK)
  if (!enforced(cfg)) {
    // Switching the approval off is itself a rule change: it holds once a person approved exactly that.
    const known = Object.keys(lock).length > 0 ? lock : lastCommittedLock(root, cfg)
    const wasOn = Object.keys(known).length > 0 ? known.enforce !== false : false
    return wasOn ? [{ file: CONFIG, change: "rule approval switched off" }] : []
  }
  if (Object.keys(lock).length === 0) return [{ file: lockPath(cfg), change: "never approved" }]
  const approved = isMapping(lock.files) ? (lock.files as Record<string, unknown>) : {}
  const current = fingerprints(root, cfg)
  return [
    ...Object.keys(current)
      .sort()
      .filter((file) => approved[file] !== current[file])
      .map((file) => ({ file, change: file in approved ? "changed" : "added" })),
    ...Object.keys(approved)
      .sort()
      .filter((file) => !(file in current))
      .map((file) => ({ file, change: "removed" })),
  ]
}

export function status(root: string, cfg: Record<string, unknown>) {
  const lock = readLock(root, cfg)
  const pending = changes(root, cfg)
  return {
    enforced: enforced(cfg),
    ok: pending.length === 0,
    changes: pending,
    approved_by: String(lock.approved_by ?? ""),
    approved_at: String(lock.approved_at ?? ""),
    lock: lockPath(cfg),
  }
}

/** The lock file that approves the rules as they are now. */
export function lockText(root: string, cfg: Record<string, unknown>, approver: string) {
  const record = { approved_by: approver, approved_at: now(), engine: engineId(), enforce: enforced(cfg), files: fingerprints(root, cfg) }
  return `${pyDumps(record, { indent: 2, sortKeys: true })}\n`
}

/** Writes the lock into the checkout (the caller commits it); returns its relative path. */
export function writeLock(root: string, cfg: Record<string, unknown>, approver: string) {
  const rel = lockPath(cfg)
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), lockText(root, cfg, approver))
  return rel
}

export function describe(pending: Change[]) {
  return pending.map((item) => `  ${item.change.padEnd(15)} ${item.file}`).join("\n")
}

function lockAt(root: string, rel: string): Record<string, unknown> {
  // A lock that is missing or not JSON approves nothing.
  try {
    const data = JSON.parse(readFileSync(path.join(root, rel), "utf8"))
    return isMapping(data) ? data : {}
  } catch {
    return {}
  }
}

/** The lock as it last existed in the history: a lock deleted together with the setting does not hide that approval was on. */
function lastCommittedLock(root: string, cfg: Record<string, unknown>): Record<string, unknown> {
  for (const rel of [...new Set([lockPath(cfg), DEFAULT_LOCK])]) {
    const sha = git(root, "log", "-1", "--format=%H", "--diff-filter=AM", "--", rel)
    const text = sha ? git(root, "show", `${sha}:${rel}`) : ""
    const data = parse(text)
    if (isMapping(data)) return data
  }
  return {}
}

function walk(root: string, rel = ""): string[] {
  return readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) => {
    const next = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : walk(root, next)
    return entry.isFile() ? [next] : []
  })
}

function sha(data: Buffer) {
  return createHash("sha256").update(data).digest("hex").slice(0, 20)
}

function treeSha(folder: string) {
  const digest = createHash("sha256")
  if (existsSync(folder))
    for (const name of readdirSync(folder).sort())
      if (name.endsWith(".md")) digest.update(Buffer.concat([Buffer.from(`${name}\0`), readFileSync(path.join(folder, name))]))
  return digest.digest("hex").slice(0, 20)
}

/** One hash of every file of an engine folder. */
function engineSha(folder: string) {
  const digest = createHash("sha256")
  for (const rel of walk(folder).sort()) digest.update(Buffer.concat([Buffer.from(`${rel}\0`), readFileSync(path.join(folder, rel))]))
  return digest.digest("hex").slice(0, 20)
}

function git(root: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "ignore" })
  return result.exitCode === 0 ? result.stdout.toString() : ""
}

function parse(text: string): unknown {
  // History that is not JSON counts as no lock.
  try {
    return text ? JSON.parse(text) : undefined
  } catch {
    return undefined
  }
}
