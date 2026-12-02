import { createHash } from "crypto"
import type { Plugin } from "@opencode/plugin/effect"
import type { Stream } from "effect"

/** The OpenCode events the record is made from. None of them is asked for its prompt, answer or tool content. */
export const eventTypes = [
  "session.created",
  "session.deleted",
  "session.inbox.enqueued",
  "session.execution.failed",
  "session.step.started",
  "session.step.ended",
  "session.step.failed",
  "session.tool.input.started",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "session.compaction.started",
  "permission.asked",
  "permission.replied",
] as const

declare const subscribe: Plugin.Context["event"]["subscribe"]
export type AuditEvent = Stream.Success<ReturnType<typeof subscribe<(typeof eventTypes)[number]>>>

/** One line of the record. Every field is metadata: who, when, which session, model or tool, and the outcome. */
export type Entry = {
  readonly time: string
  readonly event: string
  readonly session: string
  readonly user?: string
  readonly host?: string
} & Record<string, string | number | boolean | undefined>

/** Tools are named when their input starts and identified by call ID after that, so names are remembered here. */
export type ToolNames = Map<string, string>

export interface Actor {
  readonly user: string
  readonly host: string
}

/**
 * The record line for an event, or undefined for one that adds nothing. Session IDs are hashed: the record shows which
 * entries belong together without naming a session that may later be erased.
 */
export function toEntry(event: AuditEvent, at: number, actor: Actor | undefined, tools: ToolNames): Entry | undefined {
  const base = {
    time: new Date(at).toISOString(),
    event: event.type,
    session: sessionHash(event.data.sessionID),
    ...(actor ?? {}),
  }
  switch (event.type) {
    case "session.created":
      return {
        ...base,
        project: event.data.projectID,
        ...(event.data.parentID === undefined ? {} : { parent: sessionHash(event.data.parentID) }),
        ...(event.data.agent === undefined ? {} : { agent: event.data.agent }),
      }
    case "session.deleted":
      return base
    case "session.inbox.enqueued":
      // Only prompts; compaction and move requests are OpenCode's own housekeeping.
      if (event.data.item.type !== "user" && event.data.item.type !== "synthetic") return undefined
      return { ...base, event: "prompt", source: event.data.item.type }
    case "session.execution.failed":
      return { ...base, error: errorKind(event.data.error) }
    case "session.step.started":
      return {
        ...base,
        event: "model.request",
        agent: event.data.agent,
        provider: event.data.model.providerID,
        model: event.data.model.id,
        ...(event.data.model.variant === undefined ? {} : { variant: event.data.model.variant }),
        step: event.data.assistantMessageID,
      }
    case "session.step.ended":
      return {
        ...base,
        event: "model.response",
        step: event.data.assistantMessageID,
        finish: event.data.finish,
        inputTokens: event.data.tokens.input + event.data.tokens.cache.read + event.data.tokens.cache.write,
        outputTokens: event.data.tokens.output + event.data.tokens.reasoning,
        cost: event.data.cost,
      }
    case "session.step.failed":
      return {
        ...base,
        event: "model.failed",
        step: event.data.assistantMessageID,
        error: errorKind(event.data.error),
      }
    case "session.tool.input.started":
      tools.set(event.data.id, event.data.name)
      return undefined
    case "session.tool.called":
      return { ...base, event: "tool.call", tool: tools.get(event.data.id) ?? "unknown", call: event.data.id }
    case "session.tool.success":
      tools.delete(event.data.id)
      return { ...base, event: "tool.result", call: event.data.id, outcome: "success" }
    case "session.tool.failed":
      tools.delete(event.data.id)
      return {
        ...base,
        event: "tool.result",
        call: event.data.id,
        outcome: "failed",
        error: errorKind(event.data.error),
      }
    case "session.compaction.started":
      return { ...base, event: "compaction", reason: event.data.reason }
    case "permission.asked":
      // What was asked for, not the paths or commands it named: those can carry personal data.
      return {
        ...base,
        event: "permission.request",
        request: event.data.id,
        action: event.data.action,
        resources: event.data.resources.length,
      }
    case "permission.replied":
      return { ...base, event: "permission.decision", request: event.data.requestID, reply: event.data.reply }
  }
}

/** A short, stable stand-in for a session ID. */
export function sessionHash(sessionID: string) {
  return createHash("sha256").update(`opencode-audit:${sessionID}`).digest("hex").slice(0, 16)
}

/** The kind of an error, without its message, which can quote content. */
function errorKind(error: { readonly type: string }) {
  return error.type
}
