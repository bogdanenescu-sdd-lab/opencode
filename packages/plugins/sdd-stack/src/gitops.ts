// A thin, explicit git wrapper. Every green task is one commit (a checkpoint). Every call disables the repository's
// hooks, so nothing a model may have written into the shared `.git` runs when the harness commits, merges or
// cherry-picks. Ported from gen-harness gitops.py.

import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NO_HOOKS, run, succeeds } from "./git.js"

export interface GitSettings {
  readonly cleanRoots?: string[]
  readonly userName?: string
  readonly userEmail?: string
  readonly inboxBranch?: string
  readonly tagComplete?: string
}

export class Git {
  readonly cleanRoots: string[]
  identity: string[]
  inboxBranch: string
  tagComplete: string
  /** files of a commit -> the ones the inbox may not carry */
  inboxGuard?: (files: string[]) => string[]
  /** problems of the project as it now is */
  inboxCheck?: () => Promise<string[]> | string[]
  /** [commit, files or problems] set aside */
  inboxRefused: [string, string[]][] = []

  constructor(
    readonly root: string,
    settings: GitSettings = {},
  ) {
    this.cleanRoots = [...(settings.cleanRoots ?? [])]
    this.identity = ["-c", `user.name=${settings.userName ?? "harness-agent"}`, "-c", `user.email=${settings.userEmail ?? "harness-agent@localhost"}`]
    this.inboxBranch = settings.inboxBranch ?? "inbox"
    this.tagComplete = settings.tagComplete ?? ""
  }

  private git(args: string[], check = true) {
    return run(this.root, args, { check })
  }

  /** The same configuration bound to another checkout of the repository (an isolated worktree). */
  at(folder: string) {
    const other = new Git(folder, { cleanRoots: this.cleanRoots })
    other.identity = this.identity
    other.inboxBranch = this.inboxBranch
    other.tagComplete = this.tagComplete
    return other
  }

  worktreeAdd(folder: string, rev: string) {
    this.git(["worktree", "add", "--detach", "--force", folder, rev])
  }

  worktreeRemove(folder: string) {
    this.git(["worktree", "remove", "--force", folder], false)
    this.git(["worktree", "prune"], false)
  }

  /** Brings the commit made in a worktree into this checkout; only a fast-forward is accepted. */
  fastForward(sha: string) {
    this.git(["merge", "--ff-only", "-q", sha])
  }

  head() {
    return this.git(["rev-parse", "HEAD"]).trim()
  }

  isRepo() {
    return succeeds(this.root, ["rev-parse", "--git-dir"])
  }

  /** The shared `.git` directory (the same for the main checkout and every worktree). */
  commonDir() {
    const out = this.git(["rev-parse", "--git-common-dir"]).trim()
    return path.isAbsolute(out) ? out : path.normalize(path.join(this.root, out))
  }

  status() {
    return this.git(["status", "--porcelain"])
  }

  /** Files changed against the checkpoint: tracked differences and new untracked (not ignored) files, names as they are. */
  changedFiles(since: string) {
    const tracked = this.git(["diff", "--name-only", "-z", since, "--"]).split("\0")
    const untracked = this.git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0")
    return [...new Set([...tracked, ...untracked].filter(Boolean))].sort()
  }

  /** Files a commit touched (used to lock the tests a test-first task wrote). */
  changedInCommit(sha: string) {
    return this.git(["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha], false)
      .split("\n")
      .filter(Boolean)
      .sort()
  }

  diffStat(since: string) {
    return this.git(["diff", "--stat", since, "--"])
  }

  /**
   * Back to the checkpoint. `everything` (an isolated worktree, which holds nothing but the task): every untracked and
   * ignored file goes. Otherwise untracked files are removed only inside the configured roots and `extraRoots`; with
   * no root at all nothing is cleaned - `git clean` without a path would delete every untracked file of the repository.
   */
  resetTo(checkpoint: string, extraRoots: string[] = [], everything = false) {
    this.git(["reset", "--hard", checkpoint])
    if (everything) {
      this.git(["clean", "-fdx"])
      return
    }
    const roots = [...new Set([...this.cleanRoots, ...extraRoots])]
    if (roots.length > 0) this.git(["clean", "-fd", "--", ...roots])
  }

  /** Removes ignored files only (build output, caches), so the gates build from the sources alone. */
  cleanIgnored() {
    this.git(["clean", "-fdX"])
  }

  ignoredFiles(skip: string[] = []) {
    const excluded = skip.filter(Boolean).map((item) => `:(exclude)${item.replace(/\/+$/, "")}`)
    return this.git(["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", ".", ...excluded])
      .split("\0")
      .filter(Boolean)
  }

  /**
   * Keeps a copy of what a reset is about to discard: the tracked difference as work.patch and the untracked files
   * under untracked/. Never throws; returns the number of untracked files saved.
   */
  saveWork(dest: string, since: string, maxFiles = 300, maxBytes = 5_000_000) {
    let saved = 0
    // Keeping the discarded work is a courtesy to people; a failure to keep it must not stop the run.
    try {
      mkdirSync(dest, { recursive: true })
      writeFileSync(path.join(dest, "work.patch"), this.git(["diff", since, "--"], false))
      let total = 0
      for (const rel of this.git(["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean).slice(0, maxFiles)) {
        const source = path.join(this.root, rel)
        if (!existsSync(source) || !statSync(source).isFile()) continue
        const size = statSync(source).size
        if (total + size > maxBytes) continue
        const target = path.join(dest, "untracked", rel)
        mkdirSync(path.dirname(target), { recursive: true })
        copyFileSync(source, target)
        total += size
        saved++
      }
    } catch {
      return saved
    }
    return saved
  }

  /**
   * Applies the commits pushed to the inbox branch (or to `ref`, e.g. a remote's inbox) that HEAD does not have yet.
   * A person commits there while a run owns the working branch; the runner calls this between tasks. `git cherry`
   * makes it idempotent. Nothing is applied while tracked files have uncommitted changes; a commit that conflicts is
   * aborted and left for a person. A commit that touches what `inboxGuard` does not allow, or that leaves a project
   * that cannot run, is set aside, listed in `inboxRefused` and not offered again. Returns the short ids applied.
   */
  async applyInbox(branch = "", ref = "") {
    const target = ref || `refs/heads/${branch || this.inboxBranch}`
    if (!succeeds(this.root, ["rev-parse", "--verify", "-q", target])) return []
    const pending = this.pending(target)
    if (pending.length === 0 || this.git(["status", "--porcelain", "--untracked-files=no"]).trim()) return []
    const applied: string[] = []
    const check = this.inboxCheck
    // Only a project that is valid now can be broken by a commit.
    const sound = check !== undefined && (await check()).length === 0
    for (const sha of pending) {
      const files = this.git(["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha]).split("\n").filter(Boolean)
      const outside = this.inboxGuard ? this.inboxGuard(files) : []
      if (outside.length > 0) {
        appendFileSync(this.refusedPath(), `${sha}\n`)
        this.inboxRefused.push([sha.slice(0, 8), outside])
        continue
      }
      const picked = Bun.spawnSync(["git", ...NO_HOOKS, ...this.identity, "cherry-pick", sha], { cwd: this.root })
      if (picked.exitCode !== 0) {
        Bun.spawnSync(["git", "cherry-pick", "--abort"], { cwd: this.root })
        break
      }
      const broken = sound && check ? await check() : []
      if (broken.length > 0) {
        this.git(["reset", "-q", "--hard", "HEAD~1"])
        appendFileSync(this.refusedPath(), `${sha}\n`)
        this.inboxRefused.push([sha.slice(0, 8), broken.slice(0, 5).map((problem) => `invalid: ${problem}`)])
        continue
      }
      applied.push(sha.slice(0, 8))
    }
    return applied
  }

  commitAll(message: string) {
    this.git(["add", "-A"])
    // Nothing to commit (a verify task, say).
    if (!this.git(["status", "--porcelain"]).trim()) return this.head()
    this.git([...this.identity, "commit", "-q", "-m", message])
    return this.head()
  }

  /** Commits exactly these paths and nothing else that happens to lie in the checkout. */
  commitPaths(message: string, paths: string[]) {
    const present = paths.filter((item) => lexists(path.join(this.root, item)))
    if (present.length === 0) return this.head()
    this.git(["add", "-f", "--", ...present])
    if (!this.git(["status", "--porcelain", "--", ...present]).trim()) return this.head()
    this.git([...this.identity, "commit", "-q", "-m", message, "--", ...present])
    return this.head()
  }

  tag(name: string) {
    this.git(["tag", "-f", name])
  }

  branchExists(branch: string) {
    return succeeds(this.root, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`])
  }

  /**
   * Commits file changes (`path -> new text`, or null to delete) on top of `branch` without touching the checkout or
   * its index: the way to hand a change to a running harness, which applies the inbox branch between two tasks. The
   * branch starts at HEAD when it does not exist yet.
   */
  commitToBranch(branch: string, message: string, changes: Record<string, string | null>) {
    const base = this.git(["rev-parse", this.branchExists(branch) ? branch : "HEAD"]).trim()
    const folder = mkdtempSync(path.join(tmpdir(), "harness-index-"))
    const env = { GIT_INDEX_FILE: path.join(folder, "index") }
    const git = (args: string[], input?: string) => run(this.root, args, { env, input }).trim()
    try {
      git(["read-tree", base])
      for (const [file, text] of Object.entries(changes)) {
        if (text === null) git(["update-index", "--force-remove", "--", file])
        else git(["update-index", "--add", "--cacheinfo", `100644,${git(["hash-object", "-w", "--stdin"], text)},${file}`])
      }
      const tree = git(["write-tree"])
      // Nothing changed: an empty commit could not be applied.
      if (tree === git(["rev-parse", `${base}^{tree}`])) return base
      const commit = git([...this.identity, "commit-tree", tree, "-p", base, "-m", message])
      git(["update-ref", `refs/heads/${branch}`, commit])
      return commit
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }

  /** Subjects of the inbox commits the working branch does not have yet. */
  pendingInbox(branch = "") {
    const name = branch || this.inboxBranch
    if (!this.branchExists(name)) return []
    return this.pending(`refs/heads/${name}`).map((sha) => this.git(["log", "-1", "--format=%s", sha]).trim())
  }

  filesAt(rev: string, prefix: string) {
    return this.git(["ls-tree", "-r", "--name-only", rev, "--", prefix], false).split("\n").filter(Boolean)
  }

  show(rev: string, file: string) {
    const result = Bun.spawnSync(["git", "show", `${rev}:${file}`], { cwd: this.root })
    return result.exitCode === 0 ? result.stdout.toString() : undefined
  }

  refusedPath() {
    return path.join(this.commonDir(), "harness-inbox-refused")
  }

  /** Inbox commits HEAD does not have, without the ones refused before. */
  private pending(branch: string) {
    const file = this.refusedPath()
    const refused = new Set(existsSync(file) ? readFileSync(file, "utf8").split(/\s+/).filter(Boolean) : [])
    return this.git(["cherry", "HEAD", branch])
      .split("\n")
      .filter((line) => line.startsWith("+ "))
      .map((line) => line.split(/\s+/)[1] ?? "")
      .filter((sha) => sha && !refused.has(sha))
  }
}

function lexists(file: string) {
  // lstat sees a link that points nowhere, which existsSync does not.
  try {
    lstatSync(file)
    return true
  } catch {
    return false
  }
}
