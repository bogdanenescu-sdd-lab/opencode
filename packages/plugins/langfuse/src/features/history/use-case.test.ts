import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { LangfuseError, type Observation } from "../../shared/langfuse-api.js"
import { createHistory } from "./use-case.js"

const root: Observation = {
  id: "t1",
  traceId: "trace-1",
  parentObservationId: null,
  type: "AGENT",
  name: "turn",
  level: "DEFAULT",
  startTime: "2026-11-30T08:00:00.000Z",
  endTime: "2026-11-30T08:00:02.000Z",
  metadata: { outcome: "succeeded" },
  usageDetails: {},
  totalCost: null,
  latency: null,
  timeToFirstToken: null,
}

const fixture = (answer: () => Effect.Effect<ReadonlyArray<Observation>, LangfuseError>) => {
  const calls: string[] = []
  const clock = { now: 0 }
  const history = createHistory({
    api: {
      observations: (sessionId) => {
        calls.push(sessionId)
        return answer()
      },
    },
    now: () => clock.now,
    ttlMs: 1_000,
    maxSessions: 2,
  })
  return { history, calls, clock }
}

describe("createHistory", () => {
  test("reads a session from Langfuse and reuses the answer until it is stale", async () => {
    const { history, calls, clock } = fixture(() => Effect.succeed([root]))
    expect((await Effect.runPromise(history.read("ses_1")))?.turns).toHaveLength(1)
    await Effect.runPromise(history.read("ses_1"))
    expect(calls).toEqual(["ses_1"])
    clock.now = 1_000
    await Effect.runPromise(history.read("ses_1"))
    expect(calls).toEqual(["ses_1", "ses_1"])
  })

  test("a failure reads as no history, and is not retried at once", async () => {
    const { history, calls } = fixture(() => Effect.fail(new LangfuseError({ kind: "unreachable", message: "down" })))
    expect(await Effect.runPromise(history.read("ses_1"))).toBeUndefined()
    expect(await Effect.runPromise(history.read("ses_1"))).toBeUndefined()
    expect(calls).toHaveLength(1)
  })

  test("a session Langfuse knows nothing of is nothing", async () => {
    expect(await Effect.runPromise(fixture(() => Effect.succeed([])).history.read("ses_9"))).toBeUndefined()
  })

  test("forgets the longest unused session past its limit", async () => {
    const { history, calls } = fixture(() => Effect.succeed([root]))
    for (const id of ["a", "b", "c", "a"]) await Effect.runPromise(history.read(id))
    expect(calls).toEqual(["a", "b", "c", "a"])
  })
})
