// Plan mode, the file side: people's changes (submissions, approvals) become one commit and one ledger entry each.
// Ported from gen-harness planning.py; this part is what rule approval needs, the stages and submissions follow in
// HX-10.
//
// Where the commit goes depends on whether a run owns the working branch: with nothing running it is committed to
// the working branch at once; with a run active it goes to the inbox branch and never touches the checkout, and the
// running harness applies the inbox after its current task.

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { projectProblems } from "./backlog.js"
import { run } from "./git.js"
import { Git } from "./gitops.js"
import { inboxGuard } from "./protect.js"
import { isMapping } from "./yaml.js"

export const LIMITS: Record<string, [number, number]> = { title: [3, 140], author: [1, 80], body: [10, 20000] }

/** A request that cannot be carried out; the message is for the person. */
export class PlanError extends Error {}

/** The project's git, with the inbox guard and check a run uses. */
export function makeGit(root: string, cfg: Record<string, unknown>) {
  const settings = isMapping(cfg.git) ? cfg.git : {}
  const git = new Git(root, {
    cleanRoots: Array.isArray(settings.clean_roots) ? settings.clean_roots.map(String) : [],
    userName: String(settings.user_name ?? "harness-agent"),
    userEmail: String(settings.user_email ?? "harness-agent@localhost"),
    inboxBranch: String(settings.inbox_branch ?? "inbox"),
    tagComplete: String(settings.tag_complete ?? ""),
  })
  git.inboxGuard = inboxGuard(cfg)
  git.inboxCheck = () => projectProblems(root, typeof cfg._project_file === "string" ? cfg._project_file : undefined)
  return git
}

/** A person's text without control characters; one line unless it is a body, within the field's length. */
export function clean(text: unknown, field: string) {
  const stripped = String(text ?? "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .trim()
  const value = field === "body" ? stripped : stripped.split(/\s+/).filter(Boolean).join(" ")
  const [low, high] = LIMITS[field] ?? [0, Infinity]
  const length = Array.from(value).length
  if (length < low || length > high) throw new PlanError(`${field} must be between ${low} and ${high} characters`)
  return value
}

/** Commits `path -> text` (null deletes). Returns [commit, queued]: queued means it went to the inbox branch. */
export async function commitChanges(
  root: string,
  cfg: Record<string, unknown>,
  message: string,
  changes: Record<string, string | null>,
  busy: boolean,
): Promise<[string, boolean]> {
  const git = makeGit(root, cfg)
  if (busy) {
    // The inbox starts from the branch as it is now.
    if (git.pendingInbox().length === 0) run(root, ["branch", "-f", git.inboxBranch, "HEAD"])
    return [git.commitToBranch(git.inboxBranch, message, changes).slice(0, 12), true]
  }
  // Anything queued earlier goes in first.
  await git.applyInbox()
  for (const [rel, text] of Object.entries(changes)) {
    const file = path.join(root, rel)
    if (text === null) {
      if (existsSync(file)) rmSync(file)
      continue
    }
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  const paths = Object.keys(changes)
  run(root, ["add", "-A", "-f", "--", ...paths])
  if (run(root, ["status", "--porcelain", "--", ...paths]).trim()) run(root, [...git.identity, "commit", "-q", "-m", message, "--", ...paths])
  return [git.head().slice(0, 12), false]
}
