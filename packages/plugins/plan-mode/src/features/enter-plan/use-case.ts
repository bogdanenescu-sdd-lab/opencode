import { Effect } from "effect"
import type { PlanSession, SessionID } from "../../shared/plan-session.js"
import { planAgent } from "../../shared/plan-state.js"

export const entered =
  "You are now in Plan mode. Explore the code and write a plan; do not change files. When the plan is ready, call exit_plan with it so the user can approve it."

export const enterPlan = Effect.fn("PlanMode.enterPlan")(function* (
  session: PlanSession,
  input: { readonly sessionID: SessionID; readonly agent: string },
) {
  if (input.agent === planAgent) return "You are already in Plan mode."
  yield* session.saveState(input.sessionID, { previousAgent: input.agent })
  yield* session.switchAgent(input.sessionID, planAgent)
  return entered
})
