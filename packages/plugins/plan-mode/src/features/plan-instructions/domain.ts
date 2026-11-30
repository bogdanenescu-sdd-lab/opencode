export const exitInstruction =
  "When your plan is ready, call the exit_plan tool with the complete plan. The user approves it there, and approval switches you back to the agent you came from so you can implement it. If the user does not approve, revise the plan with their feedback. Do not implement changes while in Plan mode."

// The built-in Plan agent tells the model to wait for the user to switch agents, which would stop it from ever
// calling exit_plan. That sentence and the rest of its line are replaced.
const waitForUser = /You remain in Plan mode until the user switches agents\.[^\n]*/

/** Replaces the built-in "wait for the user" instruction, or appends the exit instruction if the text changed upstream. */
export function withExitPlan(selected: string) {
  if (waitForUser.test(selected)) return selected.replace(waitForUser, exitInstruction)
  if (selected.includes(exitInstruction)) return selected
  return `${selected}\n\n${exitInstruction}`
}
