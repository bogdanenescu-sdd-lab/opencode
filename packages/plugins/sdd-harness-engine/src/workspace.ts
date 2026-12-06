// Isolation: where a model works. Ported from gen-harness workspace.py.
//
// `worktree` (default): each task runs in its own git worktree at the last green commit, outside the project (a cache
// folder), so the harness state, the ledger and the main checkout are not reachable by a relative path. A failed attempt
// is discarded by deleting it; only a task that passes all its gates is fast-forwarded into the main checkout.
// `in-place`: the model works in the main checkout (cheaper; builds reuse caches). Nothing is protected.
//
// isolation config: mode, work_dir (default: a per-project folder under the user's cache folder), link (untracked
// paths made available in the worktree, e.g. dependency caches), link_mode (`symlink`: shared, `copy`: private).

import { createHash } from "node:crypto"
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, symlinkSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import type { Git } from "./gitops.js"
import { isMapping } from "./yaml.js"

export interface Workspace {
  readonly path: string
  readonly git: Git
  readonly isolated: boolean
  open(checkpoint: string): void
  reset(checkpoint: string, extraRoots: string[]): void
  cleanIgnored(): void
  integrate(sha: string): string
  close(): void
}

export class InPlace implements Workspace {
  readonly isolated = false
  private before: Map<string, string> | undefined

  constructor(
    readonly path: string,
    readonly git: Git,
    readonly keep: string[] = [],
    readonly clean = true,
  ) {}

  open() {
    this.before = this.clean ? this.ignored() : undefined
  }

  reset(checkpoint: string, extraRoots: string[]) {
    this.git.resetTo(checkpoint, extraRoots)
  }

  /**
   * The shared checkout keeps the ignored files it had when the task started (the person's own build output and caches).
   * What the task added or changed since goes: before the gates, so they build from the sources, and when the task
   * ends, so nothing a test wrote is waiting for the next task.
   */
  cleanIgnored() {
    if (!this.before) return
    for (const [rel, stamp] of this.ignored()) if (this.before.get(rel) !== stamp) rmSync(path.join(this.path, rel), { force: true })
  }

  integrate(sha: string) {
    return sha
  }

  close() {
    this.cleanIgnored()
    this.before = undefined
  }

  /** The files git ignores (outside the harness's own folders and `isolation.link`), with time and size. */
  private ignored() {
    const out = new Map<string, string>()
    for (const rel of this.git.ignoredFiles(this.keep)) {
      const stat = lstatOrUndefined(path.join(this.path, rel))
      if (stat) out.set(rel, `${stat.mtimeNs}:${stat.size}`)
    }
    return out
  }
}

export class Worktree implements Workspace {
  readonly isolated = true
  readonly path: string
  readonly git: Git

  constructor(
    readonly root: string,
    readonly main: Git,
    workDir: string,
    taskId: string,
    readonly link: string[],
    readonly linkMode = "symlink",
  ) {
    this.path = path.join(workDir, taskId.replaceAll("/", "_"))
    this.git = main.at(this.path)
  }

  open(checkpoint: string) {
    this.close()
    mkdirSync(path.dirname(this.path), { recursive: true })
    this.main.worktreeAdd(this.path, checkpoint)
    this.makeLinks()
  }

  reset(checkpoint: string, extraRoots: string[]) {
    this.git.resetTo(checkpoint, extraRoots, true)
    this.makeLinks()
  }

  /** Drops build output and anything else git ignores, then restores the links; the gates see sources only. */
  cleanIgnored() {
    this.git.cleanIgnored()
    this.makeLinks()
  }

  integrate(sha: string) {
    this.main.fastForward(sha)
    return this.main.head()
  }

  close() {
    if (lstatOrUndefined(this.path)) {
      this.main.worktreeRemove(this.path)
      rmSync(this.path, { recursive: true, force: true })
    }
    // Only when empty.
    removeIfEmpty(path.dirname(this.path))
  }

  private makeLinks() {
    for (const rel of this.link) {
      const source = path.join(this.root, rel)
      const dest = path.join(this.path, rel)
      if (!existsSync(source) || lstatOrUndefined(dest)) continue
      mkdirSync(path.dirname(dest), { recursive: true })
      if (this.linkMode === "copy") cpSync(source, dest, { recursive: statSync(source).isDirectory() })
      else symlinkSync(source, dest)
    }
  }
}

/** Where worktrees live. Default: outside the project, one folder per project path, under the user's cache folder. */
export function workDir(root: string, cfg: Record<string, unknown>) {
  const configured = isMapping(cfg.isolation) ? String(cfg.isolation.work_dir || "") : ""
  if (configured) return path.isAbsolute(configured) ? configured : path.join(root, configured)
  const cache = process.env.XDG_CACHE_HOME || path.join(homedir(), ".cache")
  const real = realpathSync(root)
  const name = `${path.basename(real)}-${createHash("sha256").update(real).digest("hex").slice(0, 10)}`
  return path.join(cache, "sdd-harness", "work", name)
}

export function make(root: string, main: Git, cfg: Record<string, unknown>, taskId: string): Workspace {
  const isolation = isMapping(cfg.isolation) ? cfg.isolation : {}
  const link = Array.isArray(isolation.link) ? isolation.link.map(String) : []
  if (isolation.mode === "in-place") {
    const keep = [cfg.state_dir, cfg.runs_dir, ".harness/handover.md", ...link].filter(Boolean).map(String)
    return new InPlace(root, main, keep, isolation.clean_ignored !== false)
  }
  return new Worktree(root, main, workDir(root, cfg), taskId, link, String(isolation.link_mode ?? "symlink"))
}

/** After a crash: deletes leftover worktrees (their work is discarded; the task restarts from its checkpoint). */
export function clearStale(root: string, main: Git, cfg: Record<string, unknown>) {
  const work = workDir(root, cfg)
  if (existsSync(work) && statSync(work).isDirectory())
    for (const name of readdirSync(work)) {
      main.worktreeRemove(path.join(work, name))
      rmSync(path.join(work, name), { recursive: true, force: true })
    }
  // Prunes the records of worktrees that no longer exist.
  main.worktreeRemove(path.join(work, ".none"))
}

function lstatOrUndefined(file: string) {
  // A path that does not exist is an expected answer here, not an error.
  try {
    return lstatSync(file, { bigint: true })
  } catch {
    return undefined
  }
}

function removeIfEmpty(folder: string) {
  // rmdir refuses a folder that is not empty, which is the point.
  try {
    rmdirSync(folder)
  } catch {
    return
  }
}
