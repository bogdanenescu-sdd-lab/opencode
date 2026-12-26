// The containment check. An attempt (the model run plus the gates, which execute code the model wrote) must leave the
// main checkout, the shared git folder and the harness state exactly as they were. This does not prevent a write
// outside the worktree - a sandbox does - but it makes one visible and stops the task. Ported from gen-harness
// tripwire.py, with one gap closed (findings.md 2): every file of the state folder is watched, not only state.json,
// the ledger's line count and users.json.

import { createHash } from "node:crypto"
import { appendFileSync, existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import type { Git } from "./gitops.js"

export const STATE = "harness state"
export const LEDGER = "_ledger_lines"
export const USERS = "dashboard accounts"
export const INBOX = "inbox branch"
export const GIT_DIR = "_git_dir"
export const STATE_FILES = "harness state folder"
/** Changes a ledger entry can account for. */
const VOUCHED = new Set([STATE, LEDGER, USERS, INBOX, GIT_DIR])
/**
 * Files of the state folder watched on their own terms above, the harness's own locks and save files, and the
 * background jobs a person may start from the dashboard while an attempt runs.
 */
const OWN_STATE_FILES = /^(state\.json|ledger\.jsonl|users\.json|\.lock|run\.lock|\.state\.[^/]*\.json|jobs\/.*)$/

export type Snapshot = Record<string, unknown>

export function snapshot(main: Git, stateDir: string, isolated: boolean): Snapshot {
  const common = main.commonDir()
  return {
    "git hooks": treeHash(path.join(common, "hooks")),
    "git config": fileHash(path.join(common, "config")),
    "git exclude and attribute files": treeHash(path.join(common, "info")),
    "list of refused inbox commits": fileHash(path.join(common, "harness-inbox-refused")),
    ...refs(common, main.inboxBranch),
    [GIT_DIR]: common,
    [STATE]: stateTasks(stateDir),
    [LEDGER]: ledger(stateDir).length,
    [USERS]: fileHash(path.join(stateDir, "users.json")),
    [STATE_FILES]: treeHash(stateDir, (rel) => !OWN_STATE_FILES.test(rel)),
    // In-place mode changes the main checkout by design.
    ...(isolated
      ? {
          "main checkout HEAD": main.head(),
          "main checkout files": createHash("sha256").update(main.status()).digest("hex").slice(0, 16),
        }
      : {}),
  }
}

/**
 * What an attempt changed that it must not touch. A task record another harness command changed on purpose (an
 * unblock, the accounts command, which write a ledger entry) is not a breach, and neither is an inbox commit the
 * dashboard made for a person (it records the commit in the ledger).
 */
export async function breaches(before: Snapshot, after: Snapshot, stateDir: string) {
  const out = Object.keys(before).filter((name) => !VOUCHED.has(name) && JSON.stringify(before[name]) !== JSON.stringify(after[name]))
  const since = Number(before[LEDGER] ?? 0)
  const queued = strings(after[INBOX]).filter((sha) => !strings(before[INBOX]).includes(sha))
  let vouched = queued.every((sha) => isVouched(sha, stateDir, since))
  // The dashboard commits first and writes its entry right after.
  for (let round = 0; round < 3 && !vouched; round++) {
    await Bun.sleep(250)
    vouched = queued.every((sha) => isVouched(sha, stateDir, since))
  }
  if (queued.length > 0 && !vouched) {
    // Set aside, so the next run does not take them in.
    appendFileSync(path.join(String(before[GIT_DIR] || stateDir), "harness-inbox-refused"), queued.sort().map((sha) => `${sha}\n`).join(""))
    out.push(`${INBOX} (${queued.length} commit(s) no dashboard action accounts for; set aside, not applied)`)
  }
  const old = records(before[STATE])
  const now = records(after[STATE])
  const touched = [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((id) => JSON.stringify(old[id]) !== JSON.stringify(now[id]))
  const entries = ledger(stateDir).slice(since).flatMap((line) => {
    const entry = parse(line)
    return entry ? [entry] : []
  })
  const allowed = new Set(entries.filter((entry) => entry.event === "unblocked").map((entry) => String(entry.task)))
  const accounts = entries.some((entry) => entry.event === "accounts_changed")
  if (before[USERS] !== after[USERS] && !accounts) out.push(USERS)
  const unaccounted = touched.filter((id) => !allowed.has(id)).sort()
  if (unaccounted.length > 0) out.push(`${STATE} (${unaccounted.join(", ")})`)
  return out
}

/** Every branch, tag and other ref except the inbox branch, and the inbox commits the working branch does not have. */
function refs(common: string, inbox: string) {
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", `--git-dir=${common}`, ...args])
    return result.exitCode === 0 ? result.stdout.toString().split("\n").filter(Boolean) : []
  }
  const ref = `refs/heads/${inbox}`
  const others = git("for-each-ref", "--format=%(objectname) %(refname)").filter((line) => !line.endsWith(` ${ref}`))
  return {
    "git branches and tags": createHash("sha256").update(others.join("\n")).digest("hex").slice(0, 16),
    [INBOX]: git("rev-list", ref, "--not", "HEAD", "--"),
  }
}

function isVouched(sha: string, stateDir: string, since: number) {
  return ledger(stateDir)
    .slice(since)
    .some((line) => {
      const entry = parse(line)
      return Boolean(entry?.queued && entry.commit && sha.startsWith(String(entry.commit)))
    })
}

function stateTasks(stateDir: string) {
  const file = path.join(stateDir, "state.json")
  const data = existsSync(file) ? parse(readFileSync(file, "utf8")) : undefined
  return data && typeof data.tasks === "object" && data.tasks !== null ? data.tasks : {}
}

function ledger(stateDir: string) {
  const file = path.join(stateDir, "ledger.jsonl")
  return existsSync(file) ? readFileSync(file, "utf8").split(/(?<=\n)/).filter((line) => line.length > 0) : []
}

function fileHash(file: string) {
  return existsSync(file) && statSync(file).isFile() ? createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16) : "-"
}

/** A hash over the names, contents and modes of a folder's files (`keep` decides which relative paths count). */
function treeHash(folder: string, keep: (rel: string) => boolean = () => true) {
  const digest = createHash("sha256")
  const walk = (dir: string) => {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const full = path.join(dir, entry.name)
      const rel = path.relative(folder, full)
      if (entry.isDirectory()) walk(full)
      else if (keep(rel)) {
        digest.update(rel)
        digest.update(fileHash(full))
        digest.update(lstatSync(full).mode.toString(8))
      }
    }
  }
  walk(folder)
  return digest.digest("hex").slice(0, 16)
}

function parse(text: string): Record<string, unknown> | undefined {
  // A line or a file that is not JSON is not an entry; the chain check reports it.
  try {
    const value = JSON.parse(text)
    return value && typeof value === "object" ? value : undefined
  } catch {
    return undefined
  }
}

function records(value: unknown) {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

function strings(value: unknown) {
  return Array.isArray(value) ? value.map(String) : []
}
