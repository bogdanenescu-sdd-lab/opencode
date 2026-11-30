import { describe, expect, test } from "bun:test"
import { createTracker, type Ids, type TraceEvent, type Usage } from "./domain.js"

const counter = () => {
  const state = { trace: 0, span: 0 }
  return { trace: () => `trace-${++state.trace}`, span: () => `span-${++state.span}` } satisfies Ids
}
const usage: Usage = { input: 100, output: 20, reasoning: 5, cacheRead: 40, cacheWrite: 0 }

const feed = (tracker: ReturnType<typeof createTracker>, events: ReadonlyArray<TraceEvent>) =>
  events.flatMap((event) => {
    const finished = tracker.apply(event)
    return finished === undefined ? [] : [finished]
  })

const turnStart = (at: number, sessionID = "ses_1"): TraceEvent => ({
  type: "turn.started",
  sessionID,
  at,
  directory: "/work",
})
const stepStart = (at: number, messageID: string, sessionID = "ses_1"): TraceEvent => ({
  type: "step.started",
  sessionID,
  at,
  messageID,
  agent: "build",
  provider: "lmstudio",
  model: "qwen3-coder",
  startedAt: at,
})

describe("createTracker", () => {
  test("follows a turn with a model call and a tool call and returns it when the turn ends", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      turnStart(1_000),
      stepStart(1_100, "msg_1"),
      { type: "step.first-token", sessionID: "ses_1", at: 1_600, messageID: "msg_1" },
      { type: "tool.input", sessionID: "ses_1", at: 1_700, messageID: "msg_1", callID: "call_1", name: "read" },
      { type: "step.streamed", sessionID: "ses_1", at: 2_000, messageID: "msg_1" },
      { type: "tool.called", sessionID: "ses_1", at: 2_050, messageID: "msg_1", callID: "call_1" },
      { type: "tool.succeeded", sessionID: "ses_1", at: 2_150, messageID: "msg_1", callID: "call_1" },
      {
        type: "step.ended",
        sessionID: "ses_1",
        at: 2_200,
        messageID: "msg_1",
        finish: "tool-calls",
        usage,
        cost: 0.002,
      },
      { type: "turn.ended", sessionID: "ses_1", at: 2_300, outcome: "succeeded" },
    ])
    expect(tracker.active()).toBe(0)
    expect(turn).toMatchObject({
      traceId: "trace-1",
      rootId: "span-1",
      sessionID: "ses_1",
      directory: "/work",
      startedAt: 1_000,
      endedAt: 2_300,
      outcome: "succeeded",
      dropped: 0,
    })
    expect(turn?.steps).toHaveLength(1)
    expect(turn?.steps[0]).toMatchObject({
      id: "span-2",
      index: 1,
      model: "qwen3-coder",
      provider: "lmstudio",
      startedAt: 1_100,
      firstTokenAt: 1_600,
      streamedAt: 2_000,
      endedAt: 2_200,
      finish: "tool-calls",
      usage,
      cost: 0.002,
    })
    // The tool starts when its call is made, not while the model is still writing the input.
    expect(turn?.steps[0]?.tools).toEqual([
      { id: "span-3", callID: "call_1", name: "read", startedAt: 2_050, endedAt: 2_150, status: "ok" },
    ])
  })

  test("records failures of a model call and of a tool call", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      turnStart(0),
      stepStart(10, "msg_1"),
      { type: "tool.input", sessionID: "ses_1", at: 20, messageID: "msg_1", callID: "c1", name: "edit" },
      {
        type: "tool.failed",
        sessionID: "ses_1",
        at: 30,
        messageID: "msg_1",
        callID: "c1",
        error: { type: "tool", status: undefined },
      },
      { type: "step.failed", sessionID: "ses_1", at: 40, messageID: "msg_1", error: { type: "api", status: 429 } },
      { type: "turn.ended", sessionID: "ses_1", at: 50, outcome: "failed", error: { type: "api", status: 429 } },
    ])
    expect(turn?.outcome).toBe("failed")
    expect(turn?.steps[0]).toMatchObject({ error: { type: "api", status: 429 }, endedAt: 40 })
    expect(turn?.steps[0]?.tools[0]).toMatchObject({ status: "error", error: { type: "tool" } })
  })

  test("a turn that is interrupted keeps its unfinished work open", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      turnStart(0),
      stepStart(10, "msg_1"),
      { type: "tool.input", sessionID: "ses_1", at: 20, messageID: "msg_1", callID: "c1", name: "shell" },
      { type: "turn.ended", sessionID: "ses_1", at: 30, outcome: "interrupted", reason: "user" },
    ])
    expect(turn).toMatchObject({ outcome: "interrupted", reason: "user" })
    expect(turn?.steps[0]?.endedAt).toBeUndefined()
    expect(turn?.steps[0]?.tools[0]?.status).toBe("running")
  })

  test("sessions are tracked separately", () => {
    const tracker = createTracker(counter())
    const finished = feed(tracker, [
      turnStart(0, "a"),
      turnStart(1, "b"),
      stepStart(2, "m1", "a"),
      stepStart(3, "m2", "b"),
      { type: "turn.ended", sessionID: "b", at: 4, outcome: "succeeded" },
    ])
    expect(finished.map((turn) => [turn.sessionID, turn.steps.map((step) => step.messageID)])).toEqual([["b", ["m2"]]])
    expect(tracker.active()).toBe(1)
  })

  test("ignores events for a turn it didn't see start, and unknown steps and tools", () => {
    const tracker = createTracker(counter())
    expect(
      feed(tracker, [
        stepStart(1, "msg_early"),
        { type: "turn.ended", sessionID: "ses_1", at: 2, outcome: "succeeded" },
        turnStart(10),
        { type: "step.ended", sessionID: "ses_1", at: 11, messageID: "unknown", finish: "stop", usage, cost: 0 },
        { type: "tool.succeeded", sessionID: "ses_1", at: 12, messageID: "unknown", callID: "x" },
        { type: "turn.ended", sessionID: "ses_1", at: 13, outcome: "succeeded" },
      ]).map((turn) => turn.steps.length),
    ).toEqual([0])
  })

  test("a new turn closes one that never reported its end", () => {
    const tracker = createTracker(counter())
    const finished = feed(tracker, [turnStart(0), stepStart(1, "m1"), turnStart(5)])
    expect(finished).toHaveLength(1)
    expect(finished[0]).toMatchObject({ outcome: "interrupted", reason: "restarted", endedAt: 5 })
    expect(tracker.active()).toBe(1)
  })

  test("a deleted session is forgotten", () => {
    const tracker = createTracker(counter())
    expect(feed(tracker, [turnStart(0), { type: "session.deleted", sessionID: "ses_1", at: 1 }])).toEqual([])
    expect(tracker.active()).toBe(0)
  })

  test("limits what it keeps and counts what it drops", () => {
    const tracker = createTracker(counter(), { maxSteps: 2, maxToolsPerStep: 1, maxActiveTurns: 2 })
    const [turn] = feed(tracker, [
      turnStart(0),
      stepStart(1, "m1"),
      stepStart(2, "m2"),
      stepStart(3, "m3"),
      { type: "tool.input", sessionID: "ses_1", at: 4, messageID: "m1", callID: "c1", name: "read" },
      { type: "tool.input", sessionID: "ses_1", at: 5, messageID: "m1", callID: "c2", name: "read" },
      { type: "tool.input", sessionID: "ses_1", at: 5, messageID: "m1", callID: "c1", name: "read" },
      { type: "turn.ended", sessionID: "ses_1", at: 6, outcome: "succeeded" },
    ])
    expect(turn?.steps).toHaveLength(2)
    expect(turn?.steps[0]?.tools).toHaveLength(1)
    expect(turn?.dropped).toBe(2)

    feed(tracker, [turnStart(0, "a"), turnStart(0, "b"), turnStart(0, "c")])
    expect(tracker.active()).toBe(2)
  })
})
