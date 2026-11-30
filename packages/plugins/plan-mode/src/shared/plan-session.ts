import { Agent, Tool, type Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { readPlanState, writePlanState, type PlanState } from "./plan-state.js"

export type SessionID = Tool.Context["sessionID"]

/** Port: the session operations plan mode needs. */
export interface PlanSession {
  readonly state: (sessionID: SessionID) => Effect.Effect<PlanState | undefined, Tool.Error>
  readonly saveState: (sessionID: SessionID, state: PlanState | undefined) => Effect.Effect<void, Tool.Error>
  readonly switchAgent: (sessionID: SessionID, agent: string) => Effect.Effect<void, Tool.Error>
}

/** Adapter: plan state lives in durable session metadata, so it survives restarts. */
export function planSession(session: Plugin.Context["session"]): PlanSession {
  return {
    state: (sessionID) =>
      session.get({ sessionID }).pipe(
        Effect.map((info) => readPlanState(info.metadata)),
        Effect.mapError((error) => new Tool.Error({ message: "Unable to read the session", error })),
      ),
    saveState: (sessionID, state) =>
      session.get({ sessionID }).pipe(
        Effect.flatMap((info) => session.update({ sessionID, metadata: writePlanState(info.metadata, state) })),
        Effect.mapError((error) => new Tool.Error({ message: "Unable to save the Plan mode state", error })),
      ),
    switchAgent: (sessionID, agent) =>
      session
        .switchAgent({ sessionID, agent: Agent.ID.make(agent) })
        .pipe(Effect.mapError((error) => new Tool.Error({ message: `Unable to switch to the ${agent} agent`, error }))),
  }
}
