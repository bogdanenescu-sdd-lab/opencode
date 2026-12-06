import { describe, expect, test } from "bun:test"
import { createTracker, limits, type Ids, type TraceEvent, type Usage } from "./turns.js"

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
  model: "example-model",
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
      model: "example-model",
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

describe("createTracker links, automations and compactions", () => {
  const created = (parentID: string | undefined, sessionID: string): TraceEvent => ({
    type: "session.created",
    sessionID,
    at: 0,
    ...(parentID === undefined ? {} : { parentID }),
  })
  const spawn = (sessionID: string, messageID: string, callID: string, at: number): TraceEvent[] => [
    { type: "tool.input", sessionID, at, messageID, callID, name: "subagent" },
    { type: "tool.called", sessionID, at: at + 1, messageID, callID },
  ]

  test("a subagent's turn joins the parent's trace under the tool call that started it", () => {
    const tracker = createTracker(counter())
    const finished = feed(tracker, [
      created("parent", "child"),
      turnStart(1, "parent"),
      stepStart(2, "m1", "parent"),
      ...spawn("parent", "m1", "c1", 3),
      { type: "tool.succeeded", sessionID: "parent", at: 4, messageID: "m1", callID: "c1", child: "child" },
      turnStart(5, "child"),
      stepStart(6, "cm1", "child"),
      { type: "turn.ended", sessionID: "child", at: 7, outcome: "succeeded" },
      { type: "turn.ended", sessionID: "parent", at: 8, outcome: "succeeded" },
    ])
    const [child, parent] = finished
    expect(child?.sessionID).toBe("child")
    expect(parent?.sessionID).toBe("parent")
    expect(child?.parentSessionID).toBe("parent")
    expect(child?.link).toEqual({
      traceId: parent?.traceId,
      spanId: parent?.steps[0]?.tools[0]?.id,
      sessionID: "parent",
    })
    expect(parent?.link).toBeUndefined()
  })

  test("a subagent that starts before its parent's tool call reports is placed under the only running call", () => {
    const tracker = createTracker(counter())
    const finished = feed(tracker, [
      created("parent", "child"),
      turnStart(1, "parent"),
      stepStart(2, "m1", "parent"),
      ...spawn("parent", "m1", "c1", 3),
      turnStart(4, "child"),
      { type: "turn.ended", sessionID: "child", at: 5, outcome: "succeeded" },
    ])
    expect(finished[0]?.link).toMatchObject({ sessionID: "parent" })
    expect(finished[0]?.link?.spanId).toBeDefined()
  })

  test("with two subagent calls running it waits for the result instead of guessing", () => {
    const tracker = createTracker(counter())
    const finished = feed(tracker, [
      created("parent", "child"),
      turnStart(1, "parent"),
      stepStart(2, "m1", "parent"),
      ...spawn("parent", "m1", "c1", 3),
      ...spawn("parent", "m1", "c2", 5),
      turnStart(7, "child"),
      { type: "tool.succeeded", sessionID: "parent", at: 8, messageID: "m1", callID: "c2", child: "child" },
      { type: "turn.ended", sessionID: "child", at: 9, outcome: "succeeded" },
    ])
    const parentTool = finished[0]?.link?.spanId
    expect(parentTool).toBeDefined()
    // c2 is the second tool the tracker created for the parent step.
    expect(parentTool).toBe("span-4")
  })

  test("a child session that no subagent call started stays on its own, marked with its parent", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      created("owner", "run"),
      turnStart(1, "run"),
      { type: "turn.ended", sessionID: "run", at: 2, outcome: "succeeded" },
    ])
    expect(turn?.link).toBeUndefined()
    expect(turn?.parentSessionID).toBe("owner")
  })

  test("only a subagent call's result links a session, not any tool that mentions one", () => {
    const tracker = createTracker(counter())
    const finished = feed(tracker, [
      created("parent", "other"),
      turnStart(1, "parent"),
      stepStart(2, "m1", "parent"),
      { type: "tool.input", sessionID: "parent", at: 3, messageID: "m1", callID: "c1", name: "read" },
      { type: "tool.succeeded", sessionID: "parent", at: 4, messageID: "m1", callID: "c1", child: "other" },
      turnStart(5, "other"),
      { type: "turn.ended", sessionID: "other", at: 6, outcome: "succeeded" },
    ])
    expect(finished[0]?.link).toBeUndefined()
  })

  test("an automation's prompt marks the session's turns", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      {
        type: "automation.run",
        sessionID: "run",
        at: 0,
        automation: { id: "auto_1", name: "nightly", run: 3, late: false },
      },
      turnStart(1, "run"),
      { type: "turn.ended", sessionID: "run", at: 2, outcome: "succeeded" },
    ])
    expect(turn?.automation).toEqual({ id: "auto_1", name: "nightly", run: 3, late: false })
  })

  test("a compaction becomes a span with its model, tokens and cost", () => {
    const tracker = createTracker(counter())
    const [turn] = feed(tracker, [
      turnStart(0),
      { type: "compaction.started", sessionID: "ses_1", at: 1, reason: "auto" },
      {
        type: "compaction.ended",
        sessionID: "ses_1",
        at: 5,
        model: { provider: "lmstudio", id: "model-a" },
        usage,
        cost: 0.01,
        output: "Summary",
      },
      { type: "compaction.started", sessionID: "ses_1", at: 6, reason: "manual" },
      { type: "compaction.failed", sessionID: "ses_1", at: 7, error: { type: "api", status: 500 } },
      { type: "turn.ended", sessionID: "ses_1", at: 8, outcome: "succeeded" },
    ])
    expect(turn?.compactions).toMatchObject([
      {
        reason: "auto",
        startedAt: 1,
        endedAt: 5,
        model: { provider: "lmstudio", id: "model-a" },
        usage,
        cost: 0.01,
        output: "Summary",
      },
      { reason: "manual", startedAt: 6, endedAt: 7, error: { type: "api", status: 500 } },
    ])
  })

  test("an unfinished compaction stays open, and compaction events outside a turn are ignored", () => {
    const tracker = createTracker(counter())
    expect(feed(tracker, [{ type: "compaction.started", sessionID: "ses_1", at: 0, reason: "auto" }])).toEqual([])
    const [turn] = feed(tracker, [
      turnStart(1),
      { type: "compaction.started", sessionID: "ses_1", at: 2, reason: "auto" },
      { type: "turn.ended", sessionID: "ses_1", at: 3, outcome: "interrupted", reason: "user" },
    ])
    expect(turn?.compactions[0]?.endedAt).toBeUndefined()
  })

  test("limits compactions per turn and what it remembers about sessions", () => {
    const tracker = createTracker(counter(), { ...limits, maxCompactionsPerTurn: 1, maxRememberedSessions: 2 })
    const [turn] = feed(tracker, [
      created("p1", "c1"),
      created("p2", "c2"),
      created("p3", "c3"),
      turnStart(1),
      { type: "compaction.started", sessionID: "ses_1", at: 2, reason: "auto" },
      { type: "compaction.started", sessionID: "ses_1", at: 3, reason: "auto" },
      { type: "turn.ended", sessionID: "ses_1", at: 4, outcome: "succeeded" },
    ])
    expect(turn?.compactions).toHaveLength(1)
    expect(turn?.dropped).toBe(1)
    // c1 was forgotten, so its turn no longer knows its parent.
    const [forgotten] = feed(tracker, [
      turnStart(5, "c1"),
      { type: "turn.ended", sessionID: "c1", at: 6, outcome: "succeeded" },
    ])
    expect(forgotten?.parentSessionID).toBeUndefined()
    const [kept] = feed(tracker, [
      turnStart(7, "c3"),
      { type: "turn.ended", sessionID: "c3", at: 8, outcome: "succeeded" },
    ])
    expect(kept?.parentSessionID).toBe("p3")
  })

  test("closeAll ends the running turns as interrupted and empties the tracker", () => {
    const tracker = createTracker(counter())
    feed(tracker, [turnStart(0, "a"), turnStart(1, "b"), stepStart(2, "m1", "a")])
    const closed = tracker.closeAll(10, "shutdown")
    expect(closed.map((turn) => [turn.sessionID, turn.outcome, turn.reason, turn.endedAt])).toEqual([
      ["a", "interrupted", "shutdown", 10],
      ["b", "interrupted", "shutdown", 10],
    ])
    expect(closed[0]?.steps).toHaveLength(1)
    expect(tracker.active()).toBe(0)
    expect(tracker.closeAll(11, "shutdown")).toEqual([])
  })
})

describe("createTracker current", () => {
  test("gives the turn running in a session, and nothing once it ends", () => {
    const tracker = createTracker(counter())
    expect(tracker.current("ses_1")).toBeUndefined()
    feed(tracker, [turnStart(0), stepStart(1, "m1")])
    expect(tracker.current("ses_1")).toMatchObject({ sessionID: "ses_1", steps: [{ messageID: "m1" }] })
    expect(tracker.current("other")).toBeUndefined()
    feed(tracker, [{ type: "turn.ended", sessionID: "ses_1", at: 2, outcome: "succeeded" }])
    expect(tracker.current("ses_1")).toBeUndefined()
  })
})
