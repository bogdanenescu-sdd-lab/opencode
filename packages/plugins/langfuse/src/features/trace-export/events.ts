import type { Plugin } from "@opencode/plugin/effect"
import type { Stream } from "effect"
import { protect } from "./content.js"
import type { ErrorInfo, TraceEvent, Usage } from "./domain.js"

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

/** Events that carry prompts and answers. The plugin only subscribes to them when content capture is on. */
export const contentEventTypes = [
  "session.inbox.enqueued",
  "session.inbox.delivered",
  "session.inbox.cancelled",
  "session.text.ended",
] as const

/** The events to subscribe to. Without content capture, no event that carries a prompt or an answer is requested. */
export function eventTypesFor(captureContent: boolean) {
  return captureContent ? [...eventTypes, ...contentEventTypes] : [...eventTypes]
}

declare const subscribe: Plugin.Context["event"]["subscribe"]
/** One of the events above, as OpenCode delivers it. */
export type RawEvent = Stream.Success<
  ReturnType<typeof subscribe<(typeof eventTypes)[number] | (typeof contentEventTypes)[number]>>
>

export interface MappingOptions {
  /** Whether prompts, answers and tool input and output may be passed on. */
  readonly captureContent: boolean
  /** Longest piece of content kept, in characters. */
  readonly maxChars: number
}

/** Adapter: turns an OpenCode event into the plain events the trace model understands. */
export function toTraceEvent(event: RawEvent, options: MappingOptions): TraceEvent | undefined {
  const content = (text: string) => (options.captureContent ? protect(text, options.maxChars) : undefined)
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
      return { ...common, type: "turn.ended", outcome: "failed", error: errorInfo(event.data.error, content) }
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
        error: errorInfo(event.data.error, content),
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
    case "session.tool.called": {
      const input = content(JSON.stringify(event.data.input))
      return {
        ...common,
        type: "tool.called",
        messageID: event.data.assistantMessageID,
        callID: event.data.id,
        ...(input === undefined ? {} : { input }),
      }
    }
    case "session.tool.success": {
      const output = content(resultText(event.data.content))
      return {
        ...common,
        type: "tool.succeeded",
        messageID: event.data.assistantMessageID,
        callID: event.data.id,
        ...(output === undefined ? {} : { output }),
      }
    }
    case "session.tool.failed": {
      const output = content(
        [event.data.error.message, ...(event.data.content === undefined ? [] : [resultText(event.data.content)])].join(
          "\n",
        ),
      )
      return {
        ...common,
        type: "tool.failed",
        messageID: event.data.assistantMessageID,
        callID: event.data.id,
        error: errorInfo(event.data.error, content),
        ...(output === undefined ? {} : { output }),
      }
    }
    case "session.text.ended": {
      const text = content(event.data.text)
      return text === undefined
        ? undefined
        : { ...common, type: "step.text", messageID: event.data.assistantMessageID, text }
    }
    case "session.inbox.enqueued": {
      const item = event.data.item
      if (item.type !== "user" && item.type !== "synthetic") return undefined
      const text = content(item.payload.text)
      return text === undefined
        ? undefined
        : { ...common, type: "prompt.enqueued", inboxID: event.data.inboxID, source: item.type, text }
    }
    case "session.inbox.delivered":
      return options.captureContent ? { ...common, type: "prompt.delivered", inboxID: event.data.inboxID } : undefined
    case "session.inbox.cancelled":
      return options.captureContent ? { ...common, type: "prompt.cancelled", inboxID: event.data.inboxID } : undefined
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

/** The text of a tool result. Files are named, never copied. */
function resultText(
  content: ReadonlyArray<{
    readonly type: string
    readonly text?: string
    readonly name?: string | undefined
    readonly uri?: string
    readonly mime?: string
  }>,
) {
  return content
    .map((part) =>
      part.type === "text"
        ? (part.text ?? "")
        : `[file ${part.name ?? part.uri ?? ""} (${part.mime ?? "unknown type"})]`,
    )
    .join("\n")
}

// The message can echo prompts or file contents, so it is only kept, redacted and cut, when content capture is on.
function errorInfo(
  error: { readonly type: string; readonly status?: number | undefined; readonly message: string },
  content: (text: string) => string | undefined,
): ErrorInfo {
  const message = content(error.message)
  return {
    type: error.type,
    ...(error.status === undefined ? {} : { status: error.status }),
    ...(message === undefined ? {} : { message }),
  }
}
