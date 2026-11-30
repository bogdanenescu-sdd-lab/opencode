import { describe, expect, test } from "bun:test"
import { Tool } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { memorySession } from "../../../test/memory-session.js"
import type { Approval } from "./approval.js"
import { approve, approved, decide, keepPlanning, rejected } from "./domain.js"
import { exitPlan } from "./use-case.js"

const sessionID = "ses_exit" as Tool.Context["sessionID"]
const answering = (answer: ReadonlyArray<string>): Approval => ({ ask: () => Effect.succeed(answer) })

describe("decide", () => {
  test("reads the approval option, the reject option and typed feedback", () => {
    expect(decide([approve])).toEqual({ approved: true })
    expect(decide([keepPlanning])).toEqual({ approved: false })
    expect(decide(["Split step 2 into two PRs"])).toEqual({ approved: false, feedback: "Split step 2 into two PRs" })
    expect(decide([])).toEqual({ approved: false })
  })
})

describe("exit_plan", () => {
  test("approval switches back to the remembered agent and clears the state", async () => {
    const fixture = memorySession({ agent: "plan", state: { previousAgent: "review" } })
    const content = await Effect.runPromise(
      exitPlan(
        { session: fixture.session, approval: answering([approve]) },
        { sessionID, agent: "plan", plan: "1. Do it" },
      ),
    )
    expect(content).toBe(approved("review"))
    expect(fixture.record.switches).toEqual(["review"])
    expect(fixture.record.state).toBeUndefined()
  })

  test("approval falls back to build when Plan was entered manually", async () => {
    const fixture = memorySession({ agent: "plan" })
    await Effect.runPromise(
      exitPlan(
        { session: fixture.session, approval: answering([approve]) },
        { sessionID, agent: "plan", plan: "1. Do it" },
      ),
    )
    expect(fixture.record.switches).toEqual(["build"])
  })

  test("rejection stays in Plan mode and returns the feedback", async () => {
    const fixture = memorySession({ agent: "plan", state: { previousAgent: "build" } })
    const content = await Effect.runPromise(
      exitPlan(
        { session: fixture.session, approval: answering(["Add a rollback step"]) },
        { sessionID, agent: "plan", plan: "1. Do it" },
      ),
    )
    expect(content).toBe(rejected("Add a rollback step"))
    expect(fixture.record.switches).toEqual([])
    expect(fixture.record.state).toEqual({ previousAgent: "build" })
  })

  test("outside Plan mode it neither asks nor switches", async () => {
    const fixture = memorySession({ agent: "build" })
    const asked: string[] = []
    const approval: Approval = { ask: (plan) => Effect.sync(() => asked.push(plan)).pipe(Effect.as([approve])) }
    await Effect.runPromise(exitPlan({ session: fixture.session, approval }, { sessionID, agent: "build", plan: "x" }))
    expect(asked).toEqual([])
    expect(fixture.record.switches).toEqual([])
  })
})
