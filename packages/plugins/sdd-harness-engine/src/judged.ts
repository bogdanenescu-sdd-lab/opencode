// What the gates judged is what gets committed. Ported from gen-harness judged.py.
//
// The gates run code the model wrote (its tests), and that code can write files: after the scope, placeholder and
// secret checks looked at the checkout, a test could add a file, rewrite another task's code or empty an earlier test.
// So the checkout is recorded as a git tree before the gates run, compared when they are done, and the commit is
// compared with it once more: a file that differs was never judged, and the attempt does not count.

import { copyFileSync, existsSync, lstatSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { git, GitError } from "./git.js"
import { matches } from "./glob.js"
import type { Workspace } from "./workspace.js"

/** The checkout as a git tree: every tracked and every new, not ignored file as it is on disk now; the real index is left alone. */
export function tree(root: string) {
  const folder = mkdtempSync(path.join(tmpdir(), "harness-judged-"))
  const index = path.join(folder, "index")
  const env = { GIT_INDEX_FILE: index }
  try {
    const real = path.resolve(root, git(root, ["rev-parse", "--git-path", "index"]))
    if (existsSync(real)) copyFileSync(real, index)
    else git(root, ["read-tree", "HEAD"], env)
    git(root, ["add", "-A"], env)
    return git(root, ["write-tree"], env)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** The files that differ between the judged tree and another tree or commit. */
export function moved(root: string, judged: string, now: string) {
  return git(root, ["diff", "--name-only", "--no-renames", "-z", judged, now, "--"])
    .split("\0")
    .filter(Boolean)
}

/** Puts these files back as they were judged, so the next attempt starts from the model's own work. */
export function restore(root: string, judged: string, files: string[]) {
  for (const rel of files) {
    const known = Bun.spawnSync(["git", "cat-file", "-e", `${judged}:${rel}`], { cwd: root }).exitCode === 0
    if (known) git(root, ["restore", `--source=${judged}`, "--worktree", "--", rel])
    else if (lexists(path.join(root, rel))) rmSync(path.join(root, rel), { force: true })
  }
}

export function note(files: string[]) {
  return `${files.slice(0, 30).join("\n")}\nA test or a build step wrote these after the checks had looked at the checkout. Tests must not change the project's files; build output belongs in a folder that .gitignore names.`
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

/**
 * Commits the checkout and integrates it, unless it holds more than the gates judged (`own`: what the harness itself
 * adds after the gates, its evidence files). The commit that holds such files is dropped.
 */
export function commit(workspace: Workspace, message: string, judged: string, own: string[]) {
  const before = workspace.git.head()
  const sha = workspace.git.commitAll(message)
  const extra = judged ? moved(workspace.path, judged, sha).filter((file) => !matches(file, own)) : []
  if (extra.length > 0) {
    git(workspace.path, ["reset", "-q", "--hard", before])
    throw new GitError(`files changed after the gates judged them:\n${note(extra)}`)
  }
  return workspace.integrate(sha)
}
