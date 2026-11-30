import { enterPlanTool, exitPlanTool, planAgent } from "../../shared/plan-state.js"

/**
 * A whole-tool deny rule hides a tool from that agent's tool list, so each agent only sees the tool that applies to
 * it: `exit_plan` in Plan mode, `enter_plan` everywhere else.
 */
export function visibilityRule(agentID: string) {
  return { action: agentID === planAgent ? enterPlanTool : exitPlanTool, resource: "*", effect: "deny" as const }
}
