import type { Plugin } from "@opencode/plugin/effect"
import { planAgent } from "../../shared/plan-state.js"
import { withExitPlan } from "./domain.js"

/** Rewrites the Plan agent's instructions at runtime; the built-in Plan plugin's source is not changed. */
export function registerPlanInstructions(agent: Plugin.Context["agent"]) {
  return agent.transform((editor) =>
    editor.update(planAgent, (plan) => {
      if (typeof plan.instructions === "string") {
        plan.instructions = withExitPlan(plan.instructions)
        return
      }
      if (plan.instructions !== undefined) plan.instructions.selected = withExitPlan(plan.instructions.selected)
    }),
  )
}
