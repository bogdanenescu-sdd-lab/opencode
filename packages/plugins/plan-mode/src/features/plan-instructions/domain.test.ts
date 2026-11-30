import { describe, expect, test } from "bun:test"
import { exitInstruction, withExitPlan } from "./domain.js"

// The sentence the built-in Plan agent uses today (packages/core/src/plugin/plan.ts).
const builtIn = `You are in Plan mode. Discuss the plan with the user directly in the conversation.

Do not modify any other files or ask a subagent to do so.

You remain in Plan mode until the user switches agents. If the user asks you to implement changes, do not do so. Tell them they need to switch agents.`

describe("plan instructions", () => {
  test("replaces the wait-for-the-user sentence and keeps the rest", () => {
    const result = withExitPlan(builtIn)
    expect(result).toContain("Do not modify any other files")
    expect(result).toContain(exitInstruction)
    expect(result).not.toContain("Tell them they need to switch agents")
  })

  test("appends once when the built-in text changed", () => {
    const once = withExitPlan("You are in Plan mode.")
    expect(once).toBe(`You are in Plan mode.\n\n${exitInstruction}`)
    expect(withExitPlan(once)).toBe(once)
  })
})
