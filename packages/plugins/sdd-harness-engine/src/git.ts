// How the harness calls git: never with the repository's hooks (a model could have written them) and with file names
// as they are, unquoted. Ported from gen-harness gitops.py (the Git class is in gitops.ts).

import { devNull } from "node:os"

export const NO_HOOKS = ["-c", `core.hooksPath=${devNull}`, "-c", "core.quotepath=off"]

export class GitError extends Error {}

export interface GitOptions {
  /** false: return the output even when git fails */
  readonly check?: boolean
  readonly env?: Record<string, string>
  readonly input?: string
}

/** Runs git in `root`; its output, trimmed. A failure is a GitError with git's own message. */
export function git(root: string, args: string[], env?: Record<string, string>) {
  return run(root, args, { env }).trim()
}

/** Runs git in `root`; its output as git wrote it. A failure is a GitError unless `check` is false. */
export function run(root: string, args: string[], options: GitOptions = {}) {
  const result = Bun.spawnSync(["git", ...NO_HOOKS, ...args], {
    cwd: root,
    env: options.env ? { ...process.env, ...options.env } : undefined,
    stdin: options.input === undefined ? undefined : Buffer.from(options.input),
  })
  if (options.check !== false && result.exitCode !== 0) throw new GitError(`git ${args.join(" ")} failed: ${result.stderr.toString().trim()}`)
  return result.stdout.toString()
}

/** Whether git ends well, without the hooks setting (a plain query such as rev-parse --verify). */
export function succeeds(root: string, args: string[]) {
  return Bun.spawnSync(["git", ...args], { cwd: root, stdout: "ignore", stderr: "ignore" }).exitCode === 0
}
