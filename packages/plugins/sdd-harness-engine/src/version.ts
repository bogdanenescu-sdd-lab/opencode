// The engine's identity, recorded with every ledger entry so a result can be traced to the code that judged it.

import path from "node:path"
import packageJson from "../package.json"

export const VERSION = packageJson.version
const ENGINE_DIR = path.join(import.meta.dir, "..")

/** Short commit of the checkout this engine is in, with `+dirty` when the engine's files changed; empty outside git. */
export function engineCommit() {
  const sha = git("rev-parse", "--short=12", "HEAD")
  if (!sha) return ""
  return git("status", "--porcelain", "--untracked-files=no", "--", ".") ? `${sha}+dirty` : sha
}

export function engineId() {
  const commit = engineCommit()
  return commit ? `${VERSION}+${commit}` : VERSION
}

function git(...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd: ENGINE_DIR, stderr: "ignore" })
  return result.exitCode === 0 ? result.stdout.toString().trim() : ""
}
