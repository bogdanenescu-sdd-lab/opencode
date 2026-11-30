import { describe, expect, test } from "bun:test"
import { createTracker, limits, type Ids, type TraceEvent, type Usage } from "./domain.js"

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
    const tracker = createTracker(counter(), { ...limits, maxSteps: 2, maxToolsPerStep: 1, maxActiveTurns: 2 })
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

describe("createTracker content", () => {
  const prompt = (at: number, inboxID: string, text: string, sessionID = "ses_1"): TraceEvent => ({
    type: "prompt.enqueued",
    sessionID,
    at,
    inboxID,
    source: "user",
    text,
  })
  const delivered = (at: number, inboxID: string, sessionID = "ses_1"): TraceEvent => ({
    type: "prompt.delivered",
    sessionID,
    at,
    inboxID,
  })

  test("gives each model call what is new for it: the prompt first, then the tool results", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      prompt(0, "inb_1", "Fix the test"),
      turnStart(1),
      delivered(2, "inb_1"),
      stepStart(3, "m1"),
      { type: "step.text", sessionID: "ses_1", at: 4, messageID: "m1", text: "Let me look." },
      { type: "tool.input", sessionID: "ses_1", at: 5, messageID: "m1", callID: "c1", name: "read" },
      { type: "tool.called", sessionID: "ses_1", at: 6, messageID: "m1", callID: "c1", input: '{"path":"a.ts"}' },
      {
        type: "tool.succeeded",
        sessionID: "ses_1",
        at: 7,
        messageID: "m1",
        callID: "c1",
        output: "export const a = 1",
      },
      stepStart(8, "m2"),
      { type: "step.text", sessionID: "ses_1", at: 9, messageID: "m2", text: "Done." },
      { type: "turn.ended", sessionID: "ses_1", at: 10, outcome: "succeeded" },
    ])
    expect(turn?.prompts).toEqual(["Fix the test"])
    expect(turn?.steps[0]?.input).toEqual([{ role: "user", text: "Fix the test" }])
    expect(turn?.steps[0]?.output).toBe("Let me look.")
    expect(turn?.steps[0]?.tools[0]).toMatchObject({ input: '{"path":"a.ts"}', output: "export const a = 1" })
    expect(turn?.steps[1]?.input).toEqual([{ role: "tool", name: "read", text: "export const a = 1" }])
    expect(turn?.steps[1]?.output).toBe("Done.")
  })

  test("a prompt delivered before its turn is seen to start still belongs to that turn", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      prompt(0, "inb_1", "Early prompt"),
      delivered(1, "inb_1"),
      turnStart(2),
      stepStart(3, "m1"),
      { type: "turn.ended", sessionID: "ses_1", at: 4, outcome: "succeeded" },
    ])
    expect(turn?.prompts).toEqual(["Early prompt"])
    expect(turn?.steps[0]?.input).toEqual([{ role: "user", text: "Early prompt" }])
  })

  test("a cancelled prompt and a delivery nobody enqueued are ignored", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      turnStart(0),
      prompt(1, "inb_1", "Never sent"),
      { type: "prompt.cancelled", sessionID: "ses_1", at: 2, inboxID: "inb_1" },
      delivered(3, "inb_1"),
      delivered(4, "inb_unknown"),
      { type: "turn.ended", sessionID: "ses_1", at: 5, outcome: "succeeded" },
    ])
    expect(turn?.prompts).toEqual([])
  })

  test("prompts are kept per session", () => {
    const tracker = createTracker(counter())
    const finished = feed(tracker, [
      turnStart(0, "a"),
      turnStart(0, "b"),
      prompt(1, "inb_1", "for a", "a"),
      prompt(1, "inb_1", "for b", "b"),
      delivered(2, "inb_1", "b"),
      { type: "turn.ended", sessionID: "a", at: 3, outcome: "succeeded" },
      { type: "turn.ended", sessionID: "b", at: 3, outcome: "succeeded" },
    ])
    expect(finished.map((turn) => [turn.sessionID, turn.prompts])).toEqual([
      ["a", []],
      ["b", ["for b"]],
    ])
  })

  test("a failed tool's message is the next call's input too", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      turnStart(0),
      stepStart(1, "m1"),
      { type: "tool.input", sessionID: "ses_1", at: 2, messageID: "m1", callID: "c1", name: "edit" },
      {
        type: "tool.failed",
        sessionID: "ses_1",
        at: 3,
        messageID: "m1",
        callID: "c1",
        error: { type: "tool", message: "no such file" },
        output: "no such file",
      },
      stepStart(4, "m2"),
      { type: "turn.ended", sessionID: "ses_1", at: 5, outcome: "succeeded" },
    ])
    expect(turn?.steps[0]?.tools[0]).toMatchObject({
      status: "error",
      output: "no such file",
      error: { message: "no such file" },
    })
    expect(turn?.steps[1]?.input).toEqual([{ role: "tool", name: "edit", text: "no such file" }])
  })

  test("without content events, nothing has content", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      turnStart(0),
      stepStart(1, "m1"),
      { type: "tool.input", sessionID: "ses_1", at: 2, messageID: "m1", callID: "c1", name: "read" },
      { type: "tool.succeeded", sessionID: "ses_1", at: 3, messageID: "m1", callID: "c1" },
      { type: "turn.ended", sessionID: "ses_1", at: 4, outcome: "succeeded" },
    ])
    expect(turn?.prompts).toEqual([])
    expect(turn?.steps[0]?.input).toBeUndefined()
    expect(turn?.steps[0]?.output).toBeUndefined()
    expect(turn?.steps[0]?.tools[0]?.input).toBeUndefined()
    expect(turn?.steps[0]?.tools[0]?.output).toBeUndefined()
  })

  test("stops keeping content once a turn has used its budget, and counts what it left out", () => {
    const tracker = createTracker(counter(), { ...limits, maxTurnContentChars: 10 })
    const [turn] = feed(tracker, [
      turnStart(0),
      stepStart(1, "m1"),
      { type: "step.text", sessionID: "ses_1", at: 2, messageID: "m1", text: "123456" },
      { type: "step.text", sessionID: "ses_1", at: 3, messageID: "m1", text: "abcdefgh" },
      { type: "step.text", sessionID: "ses_1", at: 4, messageID: "m1", text: "xyz" },
      { type: "turn.ended", sessionID: "ses_1", at: 5, outcome: "succeeded" },
    ])
    expect(turn?.steps[0]?.output).toBe("123456\n\nxyz")
    expect(turn?.dropped).toBe(1)
  })

  test("remembers only a limited number of waiting prompts", () => {
    const tracker = createTracker(counter(), { ...limits, maxPendingPrompts: 2 })
    const [turn] = feed(tracker, [
      prompt(0, "a", "first"),
      prompt(0, "b", "second"),
      prompt(0, "c", "third"),
      turnStart(1),
      delivered(2, "a"),
      delivered(2, "b"),
      delivered(2, "c"),
      { type: "turn.ended", sessionID: "ses_1", at: 3, outcome: "succeeded" },
    ])
    expect(turn?.prompts).toEqual(["second", "third"])
  })
})
