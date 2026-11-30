import { describe, expect, test } from "bun:test"
import { Tool } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { memorySession } from "../../../test/memory-session.js"
import { enterPlan, entered } from "./use-case.js"

const sessionID = "ses_enter" as Tool.Context["sessionID"]

describe("enter_plan", () => {
  test("remembers the current agent and switches to Plan", async () => {
    const fixture = memorySession({ agent: "build" })
    const content = await Effect.runPromise(enterPlan(fixture.session, { sessionID, agent: "build" }))
    expect(content).toBe(entered)
    expect(fixture.record.state).toEqual({ previousAgent: "build" })
    expect(fixture.record.switches).toEqual(["plan"])
  })

  test("does nothing when already in Plan mode", async () => {
    const fixture = memorySession({ agent: "plan", state: { previousAgent: "review" } })
    const content = await Effect.runPromise(enterPlan(fixture.session, { sessionID, agent: "plan" }))
    expect(content).toBe("You are already in Plan mode.")
    expect(fixture.record.state).toEqual({ previousAgent: "review" })
    expect(fixture.record.switches).toEqual([])
  })
})
