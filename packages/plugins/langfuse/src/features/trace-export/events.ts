import type { Plugin } from "@opencode/plugin/effect"
import type { Stream } from "effect"
import type { TraceEvent, Usage } from "./domain.js"

/** The OpenCode events the trace is built from. All of them are public, so plugins can subscribe to them. */
export const eventTypes = [
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.step.started",
  "session.step.first-token",
  "session.step.streamed",
  "session.step.ended",
  "session.step.failed",
  "session.tool.input.started",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "session.deleted",
] as const

declare const subscribe: Plugin.Context["event"]["subscribe"]
/** One of the events above, as OpenCode delivers it. */
export type RawEvent = Stream.Success<ReturnType<typeof subscribe<(typeof eventTypes)[number]>>>

/** Adapter: turns an OpenCode event into the plain events the trace model understands. */
export function toTraceEvent(event: RawEvent): TraceEvent | undefined {
  const common = {
    sessionID: event.data.sessionID,
    at: event.created,
    ...(event.location === undefined ? {} : { directory: event.location.directory }),
  }
  switch (event.type) {
    case "session.execution.started":
      return { ...common, type: "turn.started" }
    case "session.execution.succeeded":
      return { ...common, type: "turn.ended", outcome: "succeeded" }
    case "session.execution.failed":
      return { ...common, type: "turn.ended", outcome: "failed", error: errorInfo(event.data.error) }
    case "session.execution.interrupted":
      return { ...common, type: "turn.ended", outcome: "interrupted", reason: event.data.reason }
    case "session.step.started":
      return {
        ...common,
        type: "step.started",
        messageID: event.data.assistantMessageID,
        agent: event.data.agent,
        provider: event.data.model.providerID,
        model: event.data.model.id,
        ...(event.data.model.variant === undefined ? {} : { variant: event.data.model.variant }),
        startedAt: event.data.started,
      }
    case "session.step.first-token":
      return { ...common, type: "step.first-token", messageID: event.data.assistantMessageID }
    case "session.step.streamed":
      return { ...common, type: "step.streamed", messageID: event.data.assistantMessageID }
    case "session.step.ended":
      return {
        ...common,
        type: "step.ended",
        messageID: event.data.assistantMessageID,
        finish: event.data.finish,
        usage: usage(event.data.tokens),
        cost: event.data.cost,
      }
    case "session.step.failed":
      return {
        ...common,
        type: "step.failed",
        messageID: event.data.assistantMessageID,
        error: errorInfo(event.data.error),
        ...(event.data.tokens === undefined ? {} : { usage: usage(event.data.tokens) }),
        ...(event.data.cost === undefined ? {} : { cost: event.data.cost }),
      }
    case "session.tool.input.started":
      return {
        ...common,
        type: "tool.input",
        messageID: event.data.assistantMessageID,
        callID: event.data.id,
        name: event.data.name,
      }
    case "session.tool.called":
      return { ...common, type: "tool.called", messageID: event.data.assistantMessageID, callID: event.data.id }
    case "session.tool.success":
      return { ...common, type: "tool.succeeded", messageID: event.data.assistantMessageID, callID: event.data.id }
    case "session.tool.failed":
      return {
        ...common,
        type: "tool.failed",
        messageID: event.data.assistantMessageID,
        callID: event.data.id,
        error: errorInfo(event.data.error),
      }
    case "session.deleted":
      return { ...common, type: "session.deleted" }
  }
}

function usage(tokens: {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cache: { readonly read: number; readonly write: number }
}): Usage {
  return {
    input: tokens.input,
    output: tokens.output,
    reasoning: tokens.reasoning,
    cacheRead: tokens.cache.read,
    cacheWrite: tokens.cache.write,
  }
}

// The message can echo prompts or file contents, so only its kind and HTTP status are kept.
function errorInfo(error: { readonly type: string; readonly status?: number | undefined }) {
  return { type: error.type, ...(error.status === undefined ? {} : { status: error.status }) }
}
