import { Effect } from "effect"
import type { PlanSession, SessionID } from "../../shared/plan-session.js"
import { defaultAgent, planAgent } from "../../shared/plan-state.js"
import type { Approval } from "./approval.js"
import { approved, decide, rejected } from "./domain.js"

export const exitPlan = Effect.fn("PlanMode.exitPlan")(function* (
  ports: { readonly session: PlanSession; readonly approval: Approval },
  input: { readonly sessionID: SessionID; readonly agent: string; readonly plan: string },
) {
  if (input.agent !== planAgent) return "You are not in Plan mode, so there is nothing to exit."
  const decision = decide(yield* ports.approval.ask(input.plan))
  if (!decision.approved) return rejected(decision.feedback)
  const target = (yield* ports.session.state(input.sessionID))?.previousAgent ?? defaultAgent
  yield* ports.session.saveState(input.sessionID, undefined)
  yield* ports.session.switchAgent(input.sessionID, target)
  return approved(target)
})
