// What no build task may change, whatever its paths say: the harness workspace and the tests of finished work.
// Ported from gen-harness protect.py. This part holds what contracts need; the checks of what a task may change
// arrive with the gates (HX-5).

import { realpathSync } from "node:fs"
import path from "node:path"
import { staticRoot } from "./glob.js"
import { isMapping } from "./yaml.js"

export const STAGE_IDS = ["STAGE-1", "STAGE-2", "STAGE-3"]

export function isStage(task: { readonly id: string }) {
  return STAGE_IDS.includes(task.id)
}

/** Is this path of a task a relative path that stays in the project, also after `..` and links are resolved? */
export function inside(root: string, rel: string) {
  const normal = (rel || "").replaceAll("\\", "/")
  if (!normal || normal.startsWith("/") || normal.startsWith("~") || /^[A-Za-z]:/.test(normal) || normal.split("/").includes(".."))
    return false
  const base = real(root)
  const full = real(path.join(root, staticRoot(normal) || "."))
  return full === base || full.startsWith(base + path.sep)
}

export function testsProtected(cfg: Record<string, unknown>) {
  const rules = isMapping(cfg.backlog_rules) ? cfg.backlog_rules : {}
  const gates = isMapping(cfg.gates) ? cfg.gates : {}
  return rules.protect_tests !== false && Array.isArray(gates.test_globs) && gates.test_globs.length > 0
}

/** The real path, following links, of the longest part of `file` that exists (as Python's os.path.realpath). */
function real(file: string): string {
  const absolute = path.resolve(file)
  // realpathSync fails on a path that doesn't exist; resolve its parent and keep the rest as written.
  try {
    return realpathSync(absolute)
  } catch {
    const parent = path.dirname(absolute)
    return parent === absolute ? absolute : path.join(real(parent), path.basename(absolute))
  }
}
