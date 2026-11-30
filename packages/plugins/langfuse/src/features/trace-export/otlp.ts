import { asJson } from "./content.js"
import type {
  CompactionSpan,
  ErrorInfo,
  FinishedTurn,
  InputItem,
  StepSpan,
  ToolSpan,
  Usage,
} from "../../shared/turns.js"

// Attribute names are the ones Langfuse documents for its OTLP endpoint and that docs/spike/send-test-trace.ts checked
// against a real Langfuse. They are set explicitly, so Langfuse never has to guess from generic conventions.

export interface OtlpSpan {
  readonly traceId: string
  readonly spanId: string
  readonly parentSpanId?: string
  readonly name: string
  readonly kind: 1
  readonly startTimeUnixNano: string
  readonly endTimeUnixNano: string
  readonly attributes: ReadonlyArray<{ readonly key: string; readonly value: Value }>
  readonly status: { readonly code: 0 | 1 | 2; readonly message?: string }
}

type Value =
  | { readonly stringValue: string }
  | { readonly boolValue: boolean }
  | { readonly intValue: string }
  | { readonly doubleValue: number }

type Attributes = Record<string, string | number | boolean | undefined>

export interface MappingContext {
  readonly environment: string
  /** The OpenCode version. */
  readonly release: string
}

export const traceName = "opencode turn"

/**
 * One OTLP span per observation: the turn, each model call, each compaction and each tool call. A turn that belongs to
 * another session's trace, such as a subagent's, joins that trace under the tool call that started it.
 */
export function turnSpans(turn: FinishedTurn, context: MappingContext): OtlpSpan[] {
  const linked = turn.link !== undefined
  const traceId = turn.link?.traceId ?? turn.traceId
  // The Langfuse session is the one that owns the trace, so a trace never mixes sessions.
  const common = {
    "langfuse.session.id": turn.link?.sessionID ?? turn.sessionID,
    "langfuse.environment": context.environment,
    "langfuse.release": context.release,
  }
  const toolCalls = turn.steps.reduce((sum, step) => sum + step.tools.length, 0)
  const agent = turn.steps[0]?.agent
  const tags = [
    "opencode",
    ...(agent === undefined ? [] : [agent]),
    ...(turn.automation === undefined ? [] : ["automation"]),
    ...(turn.parentSessionID !== undefined && !linked && turn.automation === undefined ? ["child-session"] : []),
  ]
  const root = span(traceId, {
    id: turn.rootId,
    ...(turn.link === undefined ? {} : { parent: turn.link.spanId }),
    name: linked ? `subagent${agent === undefined ? "" : ` (${agent})`}` : "turn",
    from: turn.startedAt,
    to: turn.endedAt,
    attributes: {
      ...common,
      "langfuse.observation.type": "agent",
      // Trace-level fields belong to the observation that starts the trace.
      "langfuse.trace.name": linked ? undefined : traceName,
      "langfuse.trace.tags": linked ? undefined : JSON.stringify(tags),
      "langfuse.observation.metadata.agent": agent,
      "langfuse.observation.metadata.directory": turn.directory,
      "langfuse.observation.metadata.outcome": turn.outcome,
      "langfuse.observation.metadata.steps": turn.steps.length,
      "langfuse.observation.metadata.tool_calls": toolCalls,
      "langfuse.observation.metadata.dropped": turn.dropped > 0 ? turn.dropped : undefined,
      "langfuse.observation.metadata.session_id": turn.sessionID,
      "langfuse.observation.metadata.parent_session_id": turn.parentSessionID,
      "langfuse.observation.metadata.automation_id": turn.automation?.id,
      "langfuse.observation.metadata.automation_name": turn.automation?.name,
      "langfuse.observation.metadata.automation_run": turn.automation?.run,
      "langfuse.observation.metadata.automation_late": turn.automation?.late,
      "langfuse.observation.input": turn.prompts.length === 0 ? undefined : asJson(turn.prompts.join("\n\n")),
      "langfuse.observation.output": lastOutput(turn),
      ...rootLevel(turn),
    },
    status: turn.outcome === "failed" ? failure(turn.error) : { code: turn.outcome === "succeeded" ? 1 : 0 },
  })
  return [
    root,
    ...turn.compactions.map((compaction) => compactionSpan(traceId, turn, compaction, common)),
    ...turn.steps.flatMap((step) => [
      generation(traceId, turn, step, common),
      ...step.tools.map((tool) => toolSpan(traceId, turn, step, tool, common)),
    ]),
  ]
}

/** A batch of spans in the OTLP/HTTP JSON shape Langfuse accepts. */
export function resourceSpans(spans: ReadonlyArray<OtlpSpan>, release: string) {
  return {
    resourceSpans: [
      {
        resource: { attributes: [attribute("service.name", "opencode"), attribute("service.version", release)] },
        scopeSpans: [{ scope: { name: "opencode-langfuse" }, spans }],
      },
    ],
  }
}

function generation(traceId: string, turn: FinishedTurn, step: StepSpan, common: Attributes) {
  const incomplete = step.endedAt === undefined
  return span(traceId, {
    id: step.id,
    parent: turn.rootId,
    name: `step ${step.index}`,
    from: step.startedAt,
    // The model call ends when its response has been read; tools run after that, inside the step.
    to: step.streamedAt ?? step.endedAt ?? turn.endedAt,
    attributes: {
      ...common,
      "langfuse.observation.type": "generation",
      "langfuse.observation.model.name": step.model,
      "langfuse.observation.usage_details":
        step.usage === undefined ? undefined : JSON.stringify(usageDetails(step.usage)),
      "langfuse.observation.cost_details":
        step.cost === undefined || step.cost <= 0 ? undefined : JSON.stringify({ total: step.cost }),
      "langfuse.observation.completion_start_time":
        step.firstTokenAt === undefined ? undefined : new Date(step.firstTokenAt).toISOString(),
      "langfuse.observation.metadata.agent": step.agent,
      "langfuse.observation.metadata.provider": step.provider,
      "langfuse.observation.metadata.variant": step.variant,
      "langfuse.observation.metadata.finish": step.finish,
      "langfuse.observation.metadata.incomplete": incomplete ? true : undefined,
      "langfuse.observation.input": step.input === undefined ? undefined : messages(step.input),
      "langfuse.observation.output":
        step.output === undefined ? undefined : JSON.stringify({ role: "assistant", content: step.output }),
      ...(step.error === undefined
        ? incomplete
          ? {
              "langfuse.observation.level": "WARNING",
              "langfuse.observation.status_message": "Ended before the model call finished",
            }
          : {}
        : { "langfuse.observation.level": "ERROR", "langfuse.observation.status_message": errorText(step.error) }),
    },
    status: step.error === undefined ? { code: 1 } : failure(step.error),
  })
}

function toolSpan(traceId: string, turn: FinishedTurn, step: StepSpan, tool: ToolSpan, common: Attributes) {
  const incomplete = tool.status === "running"
  return span(traceId, {
    id: tool.id,
    parent: step.id,
    name: tool.name,
    from: tool.startedAt,
    to: tool.endedAt ?? turn.endedAt,
    attributes: {
      ...common,
      "langfuse.observation.type": "tool",
      "langfuse.observation.metadata.call_id": tool.callID,
      "langfuse.observation.metadata.incomplete": incomplete ? true : undefined,
      "langfuse.observation.input": tool.input === undefined ? undefined : asJson(tool.input),
      "langfuse.observation.output": tool.output === undefined ? undefined : asJson(tool.output),
      ...(tool.error === undefined
        ? incomplete
          ? {
              "langfuse.observation.level": "WARNING",
              "langfuse.observation.status_message": "Ended before the tool call finished",
            }
          : {}
        : { "langfuse.observation.level": "ERROR", "langfuse.observation.status_message": errorText(tool.error) }),
    },
    status: tool.error === undefined ? { code: 1 } : failure(tool.error),
  })
}

// Prompts and tool results become chat messages, which Langfuse shows as a conversation.
function messages(items: ReadonlyArray<InputItem>) {
  return JSON.stringify(
    items.map((item) => ({
      role: item.role === "tool" ? "tool" : "user",
      ...(item.name === undefined ? {} : { name: item.name }),
      content: item.text,
    })),
  )
}

/** What the turn answered: the last thing the model wrote. */
function lastOutput(turn: FinishedTurn) {
  const text = turn.steps.findLast((step) => step.output !== undefined)?.output
  return text === undefined ? undefined : asJson(text)
}

function compactionSpan(traceId: string, turn: FinishedTurn, compaction: CompactionSpan, common: Attributes) {
  const incomplete = compaction.endedAt === undefined
  return span(traceId, {
    id: compaction.id,
    parent: turn.rootId,
    name: "compaction",
    from: compaction.startedAt,
    to: compaction.endedAt ?? turn.endedAt,
    attributes: {
      ...common,
      "langfuse.observation.type": "generation",
      "langfuse.observation.model.name": compaction.model?.id,
      "langfuse.observation.usage_details":
        compaction.usage === undefined ? undefined : JSON.stringify(usageDetails(compaction.usage)),
      "langfuse.observation.cost_details":
        compaction.cost === undefined || compaction.cost <= 0 ? undefined : JSON.stringify({ total: compaction.cost }),
      "langfuse.observation.metadata.reason": compaction.reason,
      "langfuse.observation.metadata.provider": compaction.model?.provider,
      "langfuse.observation.metadata.incomplete": incomplete ? true : undefined,
      "langfuse.observation.output":
        compaction.output === undefined ? undefined : JSON.stringify({ role: "assistant", content: compaction.output }),
      ...(compaction.error === undefined
        ? incomplete
          ? {
              "langfuse.observation.level": "WARNING",
              "langfuse.observation.status_message": "Ended before the compaction finished",
            }
          : {}
        : {
            "langfuse.observation.level": "ERROR",
            "langfuse.observation.status_message": errorText(compaction.error),
          }),
    },
    status: compaction.error === undefined ? { code: 1 } : failure(compaction.error),
  })
}

function rootLevel(turn: FinishedTurn): Attributes {
  if (turn.outcome === "failed")
    return {
      "langfuse.observation.level": "ERROR",
      "langfuse.observation.status_message": turn.error === undefined ? "Failed" : errorText(turn.error),
    }
  if (turn.outcome === "interrupted")
    return {
      "langfuse.observation.level": "WARNING",
      "langfuse.observation.status_message": `Interrupted${turn.reason === undefined ? "" : ` (${turn.reason})`}`,
    }
  return {}
}

// Totals follow OpenCode's own: every kind of token counts.
function usageDetails(usage: Usage) {
  return {
    input: usage.input,
    output: usage.output,
    total: usage.input + usage.output + usage.reasoning + usage.cacheRead + usage.cacheWrite,
    reasoning: usage.reasoning,
    cache_read: usage.cacheRead,
    cache_write: usage.cacheWrite,
  }
}

function errorText(error: ErrorInfo) {
  const head = error.status === undefined ? error.type : `${error.type} (HTTP ${error.status})`
  return error.message === undefined ? head : `${head}: ${error.message}`
}

function failure(error: ErrorInfo | undefined) {
  return { code: 2 as const, ...(error === undefined ? {} : { message: errorText(error) }) }
}

function span(
  traceId: string,
  input: {
    readonly id: string
    readonly parent?: string
    readonly name: string
    readonly from: number
    readonly to: number
    readonly attributes: Attributes
    readonly status?: OtlpSpan["status"]
  },
): OtlpSpan {
  return {
    traceId,
    spanId: input.id,
    ...(input.parent === undefined ? {} : { parentSpanId: input.parent }),
    name: input.name,
    kind: 1,
    startTimeUnixNano: nanos(input.from),
    endTimeUnixNano: nanos(Math.max(input.from, input.to)),
    attributes: Object.entries(input.attributes).flatMap(([key, value]) =>
      value === undefined ? [] : [attribute(key, value)],
    ),
    status: input.status ?? { code: 1 },
  }
}

function attribute(key: string, value: string | number | boolean) {
  return { key, value: valueOf(value) }
}

function valueOf(value: string | number | boolean): Value {
  if (typeof value === "string") return { stringValue: value }
  if (typeof value === "boolean") return { boolValue: value }
  return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value }
}

function nanos(ms: number) {
  return String(BigInt(Math.round(ms)) * 1_000_000n)
}
