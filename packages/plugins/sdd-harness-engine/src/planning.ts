// Plan mode: people submit business and technical requirements, the planning stages turn them into requirements,
// specifications, decisions and a backlog, people approve the drafts, then the build may start. Ported from
// gen-harness planning.py.
//
// This module holds the file side of that. A submission is one Markdown file under the requirements stage's `input/`
// folder; an approval sets `Status: approved` in a stage output (`status: accepted` in a decision record). Each is one
// commit and one ledger entry with the name the person gave.
//
// Where the commit goes depends on whether a run owns the working branch: with nothing running it is committed to
// the working branch at once; with a run active it goes to the inbox branch and never touches the checkout, and the
// running harness applies the inbox after its current task.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { BacklogError, load, projectProblems, type Task, validate } from "./backlog.js"
import { frontMatter } from "./docformat.js"
import { loadAdrs, problems as documentProblems } from "./documents.js"
import { run } from "./git.js"
import { Git } from "./gitops.js"
import { status as rulesStatus } from "./governance.js"
import { inboxGuard } from "./protect.js"
import { safeDump } from "./pyyaml.js"
import { enabled as signoffEnabled, status as signoffStatus } from "./signoff.js"
import { BLOCKED, DONE, RUNNING, type State, now } from "./state.js"
import { anchors, check as traceCheck, files, read, statusOf } from "./trace.js"
import { isMapping } from "./yaml.js"

export const KINDS = ["business", "technical"]
export const STAGE_IDS: Record<string, string> = { requirements: "STAGE-1", specs: "STAGE-2", backlog: "STAGE-3" }
const STAGE_NAMES = ["requirements", "specs", "backlog"]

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

/** `01_requirements/input` for the default layout: the folder next to the requirements output. */
export function inputDir(cfg: Record<string, unknown>) {
  const out = String(section(cfg, "trace").requirements ?? "").split("*")[0]?.replace(/\/+$/, "") ?? ""
  return path.posix.join(path.posix.dirname(out), "input")
}

// -- submissions ----------------------------------------------------------------------------------------------------
export async function submit(root: string, cfg: Record<string, unknown>, state: State, kind: string, title: string, author: string, body: string, busy = false) {
  if (!KINDS.includes(kind)) throw new PlanError(`kind must be one of ${KINDS.join(", ")}`)
  const cleanTitle = clean(title, "title")
  const cleanAuthor = clean(author, "author")
  const cleanBody = clean(body, "body")
  const date = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  const slug = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "requirement"
  const taken = new Set(submissions(root, cfg, state).map((item) => item.file))
  let rel = `${inputDir(cfg)}/${kind}/${stamp}-${slug}.md`
  // The same title twice in the same second.
  for (let n = 2; taken.has(rel); n++) rel = `${inputDir(cfg)}/${kind}/${stamp}-${slug}-${n}.md`
  const meta = safeDump({ kind, title: cleanTitle, author: cleanAuthor, submitted: now(date) })
  const text = `---\n${meta}---\n\n# ${cleanTitle}\n\n${cleanBody}\n`
  const [commit, queued] = await commitChanges(root, cfg, `Requirement (${kind}): ${cleanTitle}\n\nSubmitted-by: ${cleanAuthor}`, { [rel]: text }, busy)
  state.log("requirement_submitted", null, { file: rel, kind, title: cleanTitle, by: cleanAuthor, commit, queued })
  return { file: rel, commit, queued }
}

export async function withdraw(root: string, cfg: Record<string, unknown>, state: State, rel: string, author: string, busy = false) {
  const cleanAuthor = clean(author, "author")
  if (!submissions(root, cfg, state).some((item) => item.file === rel)) throw new PlanError("no such submission")
  const [commit, queued] = await commitChanges(root, cfg, `Withdraw requirement ${path.basename(rel)}\n\nWithdrawn-by: ${cleanAuthor}`, { [rel]: null }, busy)
  state.log("requirement_withdrawn", null, { file: rel, by: cleanAuthor, commit, queued })
  return { file: rel, queued }
}

export interface Submission {
  readonly file: string
  readonly kind: string
  readonly title: string
  readonly author: string
  readonly submitted: string
  readonly excerpt: string
  readonly included: boolean
  readonly queued: boolean
}

function describe(rel: string, text: string, folder: string, when: string, included: boolean, queued: boolean): Submission {
  const [meta, body] = frontMatter(text)
  const fields = meta ?? {}
  return {
    file: rel,
    kind: String(fields.kind || (KINDS.includes(folder) ? folder : "document")),
    title: String(fields.title || path.basename(rel)),
    author: String(fields.author || ""),
    submitted: String(fields.submitted || when),
    excerpt: Array.from(body.trim().replace(/^# .*\n+/, "")).slice(0, 400).join(""),
    included,
    queued,
  }
}

/**
 * Every file under the input folder, newest first. `included`: the last accepted requirements stage had it among its
 * inputs. `queued`: it waits in the inbox for the running harness.
 */
export function submissions(root: string, cfg: Record<string, unknown>, state: State): Submission[] {
  const record = state.has("STAGE-1") ? state.task("STAGE-1") : undefined
  const seen = new Set(record?.status === DONE && Array.isArray(record.inputs) ? record.inputs.map(String) : [])
  // In name order: gen-harness took the file system's order (sdd-harness/differences.md, HX-10).
  const out = files(root, `${inputDir(cfg)}/**`)
    .filter((rel) => !path.basename(rel).startsWith("."))
    .flatMap((rel) => {
      const full = path.join(root, rel)
      const text = readText(full)
      if (text === undefined) return []
      const stamp = statSync(full).mtime
      const pad = (value: number) => String(value).padStart(2, "0")
      const when = `${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}T${pad(stamp.getHours())}:${pad(stamp.getMinutes())}:${pad(stamp.getSeconds())}`
      return [describe(rel, text, path.basename(path.dirname(full)), when, seen.has(rel), false)]
    })
  const git = makeGit(root, cfg)
  if (git.isRepo() && git.pendingInbox().length > 0) {
    const have = new Set(out.map((item) => item.file))
    for (const rel of git.filesAt(git.inboxBranch, inputDir(cfg)))
      if (!have.has(rel) && !path.basename(rel).startsWith(".")) out.push(describe(rel, git.show(git.inboxBranch, rel) ?? "", rel.split("/").at(-2) ?? "", "", false, true))
  }
  // Newest first; a stable sort keeps name order among equals.
  return out.sort((a, b) => (a.submitted < b.submitted ? 1 : a.submitted > b.submitted ? -1 : 0))
}

// -- the plan as a whole --------------------------------------------------------------------------------------------
export function stageDocuments(root: string, pattern: string) {
  return files(root, pattern).map((rel) => {
    const text = read(path.join(root, rel))
    return { file: rel, status: statusOf(text) || "no status", sections: anchors(text).length, kind: "document" }
  })
}

export function decisions(root: string, cfg: Record<string, unknown>) {
  return loadAdrs(root, cfg).map((adr) => ({ file: adr.file, status: adr.status || "no status", sections: 1, kind: "decision", title: `${adr.id}: ${adr.title}` }))
}

/** Where the plan stands: submissions, each planning stage with its documents, the backlog, and what may be done next. */
export async function overview(root: string, cfg: Record<string, unknown>, state: State) {
  const subs = submissions(root, cfg, state)
  const trace = section(cfg, "trace")
  const docs: Record<string, Record<string, unknown>[]> = {
    requirements: stageDocuments(root, String(trace.requirements)),
    specs: [...stageDocuments(root, String(trace.specs)), ...decisions(root, cfg)],
  }
  let tasks: Record<string, Task> = {}
  let problems: string[]
  try {
    tasks = await load(root, cfg)
    problems = [...(await validate(root, tasks, cfg)), ...traceCheck(root, tasks, cfg)]
  } catch (error) {
    // A backlog that does not load is what the overview reports.
    tasks = {}
    problems = [error instanceof BacklogError || error instanceof Error ? error.message : String(error)]
  }
  const formatProblems = documentProblems(root, cfg)
  const steps: Record<string, unknown>[] = STAGE_NAMES.map((name) => {
    const id = STAGE_IDS[name] ?? ""
    const record: Record<string, unknown> = state.has(id) ? state.task(id) : {}
    const status = String(record.status ?? "")
    const mine = formatProblems.filter((problem) => (docs[name] ?? []).some((doc) => problem.startsWith(String(doc.file))))
    return {
      key: name,
      id,
      documents: docs[name] ?? [],
      problems: mine.slice(0, 20),
      state: status === RUNNING ? "running" : status === BLOCKED ? "failed" : status === DONE ? "generated" : "none",
      reason: status === BLOCKED ? Array.from(String(record.reason || "")).slice(0, 1200).join("") : "",
      updated_at: String(record.updated_at ?? ""),
    }
  })
  const backlogStep = steps[2] ?? {}
  backlogStep.tasks = Object.keys(tasks).length
  backlogStep.problems = problems.slice(0, 20)
  if (existsSync(path.join(root, String(cfg.backlog))))
    backlogStep.documents = [
      {
        file: String(cfg.backlog),
        sections: Object.keys(tasks).length,
        kind: "backlog",
        status: Object.keys(tasks).length > 0 && problems.length === 0 ? "valid" : problems.length > 0 ? "problems" : "empty",
      },
    ]
  const drafts = Object.values(docs)
    .flat()
    .filter((doc) => !["approved", "accepted", "superseded"].includes(String(doc.status)))
    .map((doc) => String(doc.file))
  const fresh = subs.filter((item) => !item.included)
  const git = makeGit(root, cfg)
  const rules = rulesStatus(root, cfg)
  const blocked = problems.length > 0 || formatProblems.length > 0 || !rules.ok
  const buildNote = !rules.ok
    ? "the rules changed and wait for approval"
    : problems.length > 0
      ? "the backlog has problems"
      : formatProblems.length > 0
        ? "documents leave their fixed format"
        : Object.keys(tasks).length === 0
          ? "no backlog yet"
          : drafts.length > 0
            ? `${drafts.length} document(s) not approved: tasks that depend on them will wait`
            : ""
  return {
    signoffs: signoffEnabled(cfg) ? signoffStatus(root, cfg, tasks, state) : [],
    rules,
    submissions: subs,
    new_inputs: fresh.length,
    steps,
    drafts,
    queued: git.isRepo() ? git.pendingInbox() : [],
    ready: { plan: subs.length > 0, approve: drafts.length > 0, build: Object.keys(tasks).length > 0 && !blocked, build_note: buildNote },
  }
}

function readText(file: string) {
  // A submission that cannot be read is left out, as gen-harness does.
  try {
    return readFileSync(file, "utf8").slice(0, 40000)
  } catch {
    return undefined
  }
}

function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}
