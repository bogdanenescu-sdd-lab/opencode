import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { Session } from "@opencode/schema/session"
import { SessionEvent } from "@opencode/schema/session-event"
import { SessionMessage } from "@opencode/schema/session-message"
import { toTraceEvent } from "./events.js"

// These events are built with OpenCode's own event schemas, so this test fails if the events change shape.
const sessionID = Session.ID.create()
const assistantMessageID = SessionMessage.ID.create()
const envelope = { id: "evt_test", created: 5_000, durable: { aggregateID: sessionID, seq: 1, version: 1 } }
const tokens = { input: 100, output: 20, reasoning: 5, cache: { read: 40, write: 2 } }
const directory = "/work/project"
const base = { sessionID, at: 5_000 }

describe("toTraceEvent", () => {
  test("the start and the three ways a turn can end", () => {
    const started = Schema.decodeUnknownSync(SessionEvent.Execution.Started)({
      ...envelope,
      type: "session.execution.started",
      location: { directory },
      data: { sessionID },
    })
    expect(toTraceEvent(started)).toEqual({ ...base, directory, type: "turn.started" })

    const succeeded = Schema.decodeUnknownSync(SessionEvent.Execution.Succeeded)({
      ...envelope,
      type: "session.execution.succeeded",
      data: { sessionID },
    })
    expect(toTraceEvent(succeeded)).toEqual({ ...base, type: "turn.ended", outcome: "succeeded" })

    const failed = Schema.decodeUnknownSync(SessionEvent.Execution.Failed)({
      ...envelope,
      type: "session.execution.failed",
      data: { sessionID, error: { type: "api", message: "secret prompt text", status: 500 } },
    })
    // The message is dropped: it can echo prompts or file contents.
    expect(toTraceEvent(failed)).toEqual({
      ...base,
      type: "turn.ended",
      outcome: "failed",
      error: { type: "api", status: 500 },
    })

    const interrupted = Schema.decodeUnknownSync(SessionEvent.Execution.Interrupted)({
      ...envelope,
      type: "session.execution.interrupted",
      data: { sessionID, reason: "user" },
    })
    expect(toTraceEvent(interrupted)).toEqual({ ...base, type: "turn.ended", outcome: "interrupted", reason: "user" })
  })

  test("a model call from start to end", () => {
    const started = Schema.decodeUnknownSync(SessionEvent.Step.Started)({
      ...envelope,
      type: "session.step.started",
      data: {
        sessionID,
        assistantMessageID,
        agent: "build",
        model: { id: "qwen3-coder", providerID: "lmstudio", variant: "fast" },
        started: 4_900,
      },
    })
    expect(toTraceEvent(started)).toEqual({
      ...base,
      type: "step.started",
      messageID: assistantMessageID,
      agent: "build",
      provider: "lmstudio",
      model: "qwen3-coder",
      variant: "fast",
      startedAt: 4_900,
    })

    const firstToken = Schema.decodeUnknownSync(SessionEvent.Step.FirstToken)({
      ...envelope,
      type: "session.step.first-token",
      data: { sessionID, assistantMessageID },
    })
    expect(toTraceEvent(firstToken)).toEqual({ ...base, type: "step.first-token", messageID: assistantMessageID })

    const streamed = Schema.decodeUnknownSync(SessionEvent.Step.Streamed)({
      ...envelope,
      type: "session.step.streamed",
      data: { sessionID, assistantMessageID },
    })
    expect(toTraceEvent(streamed)).toEqual({ ...base, type: "step.streamed", messageID: assistantMessageID })

    const ended = Schema.decodeUnknownSync(SessionEvent.Step.Ended)({
      ...envelope,
      type: "session.step.ended",
      data: { sessionID, assistantMessageID, finish: "tool-calls", cost: 0.002, tokens },
    })
    expect(toTraceEvent(ended)).toEqual({
      ...base,
      type: "step.ended",
      messageID: assistantMessageID,
      finish: "tool-calls",
      cost: 0.002,
      usage: { input: 100, output: 20, reasoning: 5, cacheRead: 40, cacheWrite: 2 },
    })

    const failed = Schema.decodeUnknownSync(SessionEvent.Step.Failed)({
      ...envelope,
      type: "session.step.failed",
      data: { sessionID, assistantMessageID, error: { type: "api", message: "too long", status: 400 }, tokens },
    })
    expect(toTraceEvent(failed)).toEqual({
      ...base,
      type: "step.failed",
      messageID: assistantMessageID,
      error: { type: "api", status: 400 },
      usage: { input: 100, output: 20, reasoning: 5, cacheRead: 40, cacheWrite: 2 },
    })
  })

  test("a tool call from input to result", () => {
    const toolData = { sessionID, assistantMessageID, id: "call_1" }
    const input = Schema.decodeUnknownSync(SessionEvent.Tool.Input.Started)({
      ...envelope,
      type: "session.tool.input.started",
      data: { ...toolData, name: "read" },
    })
    expect(toTraceEvent(input)).toEqual({
      ...base,
      type: "tool.input",
      messageID: assistantMessageID,
      callID: "call_1",
      name: "read",
    })

    const called = Schema.decodeUnknownSync(SessionEvent.Tool.Called)({
      ...envelope,
      type: "session.tool.called",
      data: { ...toolData, input: { path: "/secret/file" }, executed: true },
    })
    // The tool's input is never copied.
    expect(toTraceEvent(called)).toEqual({
      ...base,
      type: "tool.called",
      messageID: assistantMessageID,
      callID: "call_1",
    })

    const success = Schema.decodeUnknownSync(SessionEvent.Tool.Success)({
      ...envelope,
      type: "session.tool.success",
      durable: { ...envelope.durable, version: 2 },
      data: { ...toolData, content: [{ type: "text", text: "file contents" }], executed: true },
    })
    expect(toTraceEvent(success)).toEqual({
      ...base,
      type: "tool.succeeded",
      messageID: assistantMessageID,
      callID: "call_1",
    })

    const failed = Schema.decodeUnknownSync(SessionEvent.Tool.Failed)({
      ...envelope,
      type: "session.tool.failed",
      durable: { ...envelope.durable, version: 2 },
      data: { ...toolData, error: { type: "tool", message: "no such file /secret/file" }, executed: true },
    })
    expect(toTraceEvent(failed)).toEqual({
      ...base,
      type: "tool.failed",
      messageID: assistantMessageID,
      callID: "call_1",
      error: { type: "tool" },
    })
  })

  test("a deleted session", () => {
    const deleted = Schema.decodeUnknownSync(SessionEvent.Deleted)({
      ...envelope,
      durable: { ...envelope.durable, version: 2 },
      type: "session.deleted",
      data: { sessionID },
    })
    expect(toTraceEvent(deleted)).toEqual({ ...base, type: "session.deleted" })
  })
})
