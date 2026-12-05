// CI backends. After a green task the harness pushes the commit and waits for the pipeline of that commit. A backend
// implements `push()` (an error text or undefined) and `wait(sha)`. Ported from gen-harness ci/__init__.py.

import type { Clock } from "../clock.js"
import type { CiBackend } from "./base.js"
import { GithubActions } from "./github.js"
import { GitlabPipelines } from "./gitlab.js"

export const BACKENDS = { gitlab: GitlabPipelines, github: GithubActions }

/** The configured backend, or undefined when CI is off. It polls and times out on the engine's clock. */
export function make(root: string, cfg: Record<string, unknown>, clock: Clock): CiBackend | undefined {
  if (!cfg.enabled) return undefined
  const name = String(cfg.backend)
  if (name !== "gitlab" && name !== "github") throw new Error(`unknown ci.backend '${name}' (known: ${Object.keys(BACKENDS).join(", ")})`)
  return new BACKENDS[name](root, cfg, clock)
}
