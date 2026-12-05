// Rules do not drift: what tells a model how to work, and what decides whether its work is accepted, changes only
// with a person's approval. Ported from gen-harness governance.py. This part answers whether a file is a rule file,
// which the scope gate needs; the lock and the approval arrive with the planning stages (HX-10).

import { matches } from "./glob.js"
import { isMapping } from "./yaml.js"

export const DEFAULT_LOCK = ".harness/rules.lock"

export function settings(cfg: Record<string, unknown>) {
  return isMapping(cfg.governance) ? cfg.governance : {}
}

export function enforced(cfg: Record<string, unknown>) {
  return settings(cfg).enforce !== false
}

export function lockPath(cfg: Record<string, unknown>) {
  return String(settings(cfg).lock || DEFAULT_LOCK)
}

export function patterns(cfg: Record<string, unknown>) {
  const files = settings(cfg).files
  return [...(Array.isArray(files) ? files.map(String) : []), lockPath(cfg)]
}

export function governed(rel: string, cfg: Record<string, unknown>) {
  return enforced(cfg) && matches(rel, patterns(cfg))
}
