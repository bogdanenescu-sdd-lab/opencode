import { Option, Schema } from "effect"

export const planAgent = "plan"
/** Where `exit_plan` returns when the session has no recorded previous agent, such as after a manual switch to Plan. */
export const defaultAgent = "build"
export const metadataKey = "planMode"
export const enterPlanTool = "enter_plan"
export const exitPlanTool = "exit_plan"

const PlanState = Schema.Struct({ previousAgent: Schema.String })
export interface PlanState extends Schema.Schema.Type<typeof PlanState> {}

type Metadata = Readonly<Record<string, Schema.Json>>

/** Reads the plan state that `enter_plan` stored in session metadata. Anything else under the key is ignored. */
export function readPlanState(metadata: Metadata | undefined) {
  return Option.getOrUndefined(Schema.decodeUnknownOption(PlanState)(metadata?.[metadataKey]))
}

/** Session metadata is replaced as a whole, so the other keys are carried over. */
export function writePlanState(
  metadata: Metadata | undefined,
  state: PlanState | undefined,
): Record<string, Schema.Json> {
  const rest = Object.fromEntries(Object.entries(metadata ?? {}).filter((entry) => entry[0] !== metadataKey))
  if (state === undefined) return rest
  return { ...rest, [metadataKey]: { previousAgent: state.previousAgent } }
}
