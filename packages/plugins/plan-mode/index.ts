import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { registerEnterPlan } from "./src/features/enter-plan/tool.js"
import { registerExitPlan } from "./src/features/exit-plan/tool.js"
import { registerPlanInstructions } from "./src/features/plan-instructions/agent.js"
import { registerToolVisibility } from "./src/features/tool-visibility/agent.js"
import { planSession } from "./src/shared/plan-session.js"

export default Plugin.define({
  id: "opencode.plan-mode",
  effect: Effect.fn("PlanMode.plugin")(function* (ctx) {
    const session = planSession(ctx.session)
    yield* registerPlanInstructions(ctx.agent)
    yield* registerToolVisibility(ctx.agent)
    yield* registerEnterPlan(ctx.tool, session)
    yield* registerExitPlan(ctx.tool, session)
  }),
})
