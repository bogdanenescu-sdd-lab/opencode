// Model adapters. `model.adapter` selects one; its settings live under `adapters.<name>`. Ported from gen-harness
// adapters/__init__.py; OpenCode is the only model CLI (sdd-harness/differences.md, HX-2), `fake` serves dry runs.

import type { ExecEnv } from "../execenv.js"
import { isMapping } from "../yaml.js"
import type { ModelAdapter } from "./base.js"
import { FakeAdapter } from "./fake.js"
import { OpenCodeAdapter } from "./opencode.js"

export const ADAPTERS = { opencode: OpenCodeAdapter }

/**
 * Which CLI and model the planning stages use: `planning.adapter` and `planning.model`, else the build's adapter and
 * model. `override` (a command-line or dashboard choice) wins over the configured model.
 */
export function planningChoice(cfg: Record<string, unknown>, override = "", buildAdapter = "") {
  const plan = isMapping(cfg.planning) ? cfg.planning : {}
  const model = isMapping(cfg.model) ? cfg.model : {}
  // A dry run replaces the adapter; the choice must not change.
  const build = buildAdapter || String(model.adapter ?? "")
  const adapter = String(plan.adapter || build)
  // OpenCode recommends no planning model of its own; the project names one, or the build model plans.
  return {
    adapter,
    model: override || String(plan.model || model.name || ""),
    recommended: "",
    build_adapter: build,
    build_model: String(model.name ?? ""),
    same_adapter: adapter === build,
  }
}

/**
 * The adapter the configuration selects (`fake` is used only by dry runs); `name` picks another registered adapter
 * with its own settings.
 */
export function make(root: string, cfg: Record<string, unknown>, execenv?: ExecEnv, name = ""): ModelAdapter {
  const model = isMapping(cfg.model) ? cfg.model : {}
  const chosen = name || String(model.adapter ?? "")
  if (chosen === "fake") return new FakeAdapter(root, String(cfg.fake_fixtures_dir ?? ".harness/fixtures"))
  if (chosen !== "opencode") throw new Error(`unknown model.adapter '${chosen}' (known: ${Object.keys(ADAPTERS).join(", ")}, fake)`)
  const settings = isMapping(cfg.adapters) && isMapping(cfg.adapters[chosen]) ? cfg.adapters[chosen] : {}
  const adapter = new OpenCodeAdapter(settings, model)
  adapter.execenv = execenv
  return adapter
}
