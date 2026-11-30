import { Effect } from "effect"
import type { PlanSession } from "../src/shared/plan-session.js"
import type { PlanState } from "../src/shared/plan-state.js"

/**
 * In-memory PlanSession for use-case tests. The real adapter calls OpenCode's session API, which only exists inside a
 * running OpenCode host, the same reason core's own plugin tests stub the plugin context.
 */
export function memorySession(initial: { agent: string; state?: PlanState }) {
  const record = { agent: initial.agent, state: initial.state, switches: [] as string[] }
  const session: PlanSession = {
    state: () => Effect.sync(() => record.state),
    saveState: (_sessionID, state) =>
      Effect.sync(() => {
        record.state = state
      }),
    switchAgent: (_sessionID, agent) =>
      Effect.sync(() => {
        record.agent = agent
        record.switches.push(agent)
      }),
  }
  return { record, session }
}
