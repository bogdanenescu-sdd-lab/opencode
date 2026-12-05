// How the harness calls git: never with the repository's hooks (a model could have written them) and with file names
// as they are, unquoted. Ported from gen-harness gitops.py; the rest of it (worktrees, commits) arrives in HX-7.

import { devNull } from "node:os"

export const NO_HOOKS = ["-c", `core.hooksPath=${devNull}`, "-c", "core.quotepath=off"]

export class GitError extends Error {}

/** Runs git in `root`; its output, trimmed. A failure is a GitError with git's own message. */
export function git(root: string, args: string[], env?: Record<string, string>) {
  const result = Bun.spawnSync(["git", ...NO_HOOKS, ...args], { cwd: root, env: env ? { ...process.env, ...env } : undefined })
  if (result.exitCode !== 0) throw new GitError(`git ${args.join(" ")} failed: ${result.stderr.toString().trim()}`)
  return result.stdout.toString().trim()
}
