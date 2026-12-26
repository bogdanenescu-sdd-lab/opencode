// Review of the plan's documents by people: approving them, editing them, approving changed rules, reading them.
// Ported from gen-harness review.py.
//
// Each action is one commit (to the working branch, or to the inbox branch while a run is active) and one ledger
// entry with the name the person gave. The file side of submissions and the overview of the plan are in planning.ts.

import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { adrStatus } from "./docformat.js"
import { checkFile, kindOf } from "./documents.js"
import { changes, governed, lockPath, lockText } from "./governance.js"
import { clean, commitChanges, decisions, makeGit, PlanError, stageDocuments, submissions } from "./planning.js"
import type { State } from "./state.js"
import { requirementIds, STATUS, statusOf } from "./trace.js"
import { isMapping } from "./yaml.js"

/** The document with its status set to approved (a decision: accepted), or undefined when it already is. */
function approvedText(rel: string, text: string, cfg: Record<string, unknown>) {
  if (kindOf(rel, cfg) === "adr") return adrStatus(text) === "accepted" ? undefined : text.replace(/^status:.*$/m, "status: accepted")
  if (statusOf(text) === "approved") return undefined
  const lines = text.split(/\r\n|\r|\n/)
  if (lines.at(-1) === "") lines.pop()
  const at = lines.slice(0, 15).findIndex((line) => new RegExp(STATUS.source, "i").test(line))
  if (at < 0) return `Status: approved\n\n${text}`
  lines[at] = "Status: approved"
  return `${lines.join("\n")}\n`
}

/** Is the document approved already (a decision: accepted)? */
export function isApproved(root: string, rel: string, cfg: Record<string, unknown>) {
  return approvedText(rel, readFileSync(path.join(root, rel), "utf8"), cfg) === undefined
}

export function approvable(root: string, cfg: Record<string, unknown>) {
  const trace = isMapping(cfg.trace) ? cfg.trace : {}
  return [
    ...[String(trace.requirements), String(trace.specs)].flatMap((pattern) => stageDocuments(root, pattern).map((doc) => doc.file)),
    ...decisions(root, cfg).map((doc) => doc.file),
  ]
}

/** Approves the named stage outputs and decisions (every one not yet approved when none is named), as one commit. */
export async function approve(root: string, cfg: Record<string, unknown>, state: State, wanted: string[] | undefined, author: string, busy = false) {
  const name = clean(author, "author")
  const allowed = approvable(root, cfg)
  const chosen = (wanted && wanted.length > 0 ? wanted : allowed).filter((file) => allowed.includes(file))
  if (wanted && wanted.length > 0 && chosen.length !== wanted.length) throw new PlanError("only requirement, specification and decision documents can be approved")
  const git = makeGit(root, cfg)
  const pending = busy && git.pendingInbox().length > 0
  const edits: Record<string, string> = {}
  for (const rel of chosen) {
    const current = (pending ? git.show(git.inboxBranch, rel) : undefined) || readFileSync(path.join(root, rel), "utf8")
    const text = approvedText(rel, current, cfg)
    if (text !== undefined) edits[rel] = text
  }
  const done = Object.keys(edits).sort()
  if (done.length === 0) return { approved: done, queued: false }
  const [commit, queued] = await commitChanges(root, cfg, `Approve ${done.map((file) => path.basename(file)).join(", ")}\n\nApproved-by: ${name}`, edits, busy)
  state.log("documents_approved", null, { files: done, by: name, commit, queued })
  return { approved: done, queued }
}

/** Records a person's approval of the rules as they are now: the lock file, one commit, one ledger entry. */
export async function approveRules(root: string, cfg: Record<string, unknown>, state: State, author: string, busy = false) {
  const name = clean(author, "author")
  const pending = changes(root, cfg)
  if (pending.length === 0) return { approved: [], queued: false }
  const [commit, queued] = await commitChanges(
    root,
    cfg,
    `Approve rules (${pending.length} change(s))\n\nApproved-by: ${name}`,
    { [lockPath(cfg)]: lockText(root, cfg, name) },
    busy,
  )
  state.log("rules_approved", null, { by: name, changes: pending.slice(0, 50), commit, queued })
  return { approved: pending, queued }
}

/** The text of a submission, a stage output, a decision, the backlog or a rule file; nothing else. */
export function document(root: string, cfg: Record<string, unknown>, state: State, rel: string) {
  const subs = new Map(submissions(root, cfg, state).map((item) => [item.file, item]))
  const allowed = new Set([...subs.keys(), String(cfg.backlog), ...approvable(root, cfg)])
  const full = path.join(root, rel)
  const isFile = existsSync(full) && statSync(full).isFile()
  if (!allowed.has(rel) && !(governed(rel, cfg) && isFile)) return undefined
  // A submission that is still in the inbox.
  const git = makeGit(root, cfg)
  const text = isFile ? Array.from(readFileSync(full, "utf8")).slice(0, 400_000).join("") : (git.show(git.inboxBranch, rel) ?? "")
  return { file: rel, text, status: statusOf(text), editable: approvable(root, cfg).includes(rel) }
}

/**
 * A person's edit of a requirement, specification or decision document. The new text must follow the fixed format of
 * its kind, and an edited document is a draft again: whoever approves it approves the new text.
 */
export async function saveDocument(root: string, cfg: Record<string, unknown>, state: State, rel: string, text: string, author: string, busy = false) {
  const name = clean(author, "author")
  if (!approvable(root, cfg).includes(rel)) throw new PlanError("only requirement, specification and decision documents can be edited here")
  let body = String(text ?? "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("\r\n", "\n")
  if (!body.trim() || Array.from(body).length > 400_000) throw new PlanError("the document is empty or too large")
  if (!body.endsWith("\n")) body += "\n"
  body = kindOf(rel, cfg) === "adr" ? body.replace(/^status:.*$/m, "status: proposed") : body.replace(/^Status: approved(?=\n|$)/, "Status: draft")
  const problems = checkFile(root, cfg, rel, requirementIds(root, cfg), body)
  if (problems.length > 0) throw new PlanError(`the document does not follow its fixed format:\n${problems.slice(0, 20).join("\n")}`)
  if (body === readFileSync(path.join(root, rel), "utf8")) return { file: rel, changed: false, queued: false }
  const [commit, queued] = await commitChanges(root, cfg, `Edit ${path.basename(rel)}\n\nEdited-by: ${name}`, { [rel]: body }, busy)
  state.log("document_edited", null, { file: rel, by: name, commit, queued })
  return { file: rel, changed: true, queued }
}
