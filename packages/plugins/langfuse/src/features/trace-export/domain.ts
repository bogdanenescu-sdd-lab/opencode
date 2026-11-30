// The trace model: what OpenCode did during one turn, kept as plain data. It imports nothing from OpenCode or Langfuse,
// so it is tested by feeding it events.

/** A turn is one run of a session from its start to the moment it goes idle: every model call and tool call between. */
export type Outcome = "succeeded" | "failed" | "interrupted"

export interface Usage {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
}

/** What is known about a failure without sending its message, which can echo prompts or file contents. */
export interface ErrorInfo {
  readonly type: string
  readonly status?: number
}

export interface ToolSpan {
  readonly id: string
  readonly callID: string
  readonly name: string
  startedAt: number
  endedAt?: number
  status: "running" | "ok" | "error"
  error?: ErrorInfo
}

export interface StepSpan {
  readonly id: string
  readonly messageID: string
  /** Counts from 1 within the turn. */
  readonly index: number
  readonly agent: string
  readonly provider: string
  readonly model: string
  readonly variant?: string
  readonly startedAt: number
  firstTokenAt?: number
  streamedAt?: number
  endedAt?: number
  finish?: string
  usage?: Usage
  cost?: number
  error?: ErrorInfo
  readonly tools: ToolSpan[]
}

export interface Turn {
  readonly traceId: string
  readonly rootId: string
  readonly sessionID: string
  readonly startedAt: number
  readonly directory?: string
  readonly steps: StepSpan[]
  /** Model calls and tool calls left out because a limit was reached. */
  dropped: number
}

export interface FinishedTurn extends Turn {
  readonly endedAt: number
  readonly outcome: Outcome
  readonly error?: ErrorInfo
  readonly reason?: string
}

export type TraceEvent = {
  readonly sessionID: string
  /** Milliseconds since the epoch. */
  readonly at: number
  readonly directory?: string
} & (
  | { readonly type: "turn.started" }
  | { readonly type: "turn.ended"; readonly outcome: Outcome; readonly error?: ErrorInfo; readonly reason?: string }
  | {
      readonly type: "step.started"
      readonly messageID: string
      readonly agent: string
      readonly provider: string
      readonly model: string
      readonly variant?: string
      /** When the request was sent. */
      readonly startedAt: number
    }
  | { readonly type: "step.first-token"; readonly messageID: string }
  | { readonly type: "step.streamed"; readonly messageID: string }
  | {
      readonly type: "step.ended"
      readonly messageID: string
      readonly finish: string
      readonly usage: Usage
      readonly cost: number
    }
  | {
      readonly type: "step.failed"
      readonly messageID: string
      readonly error: ErrorInfo
      readonly usage?: Usage
      readonly cost?: number
    }
  | { readonly type: "tool.input"; readonly messageID: string; readonly callID: string; readonly name: string }
  | { readonly type: "tool.called"; readonly messageID: string; readonly callID: string }
  | { readonly type: "tool.succeeded"; readonly messageID: string; readonly callID: string }
  | { readonly type: "tool.failed"; readonly messageID: string; readonly callID: string; readonly error: ErrorInfo }
  | { readonly type: "session.deleted" }
)

export interface Limits {
  readonly maxSteps: number
  readonly maxToolsPerStep: number
  readonly maxActiveTurns: number
}

export const limits: Limits = {
  /** Model calls kept per turn. */
  maxSteps: 500,
  maxToolsPerStep: 200,
  /** Turns tracked at once. The oldest is forgotten past this, so a missed end can't grow memory without bound. */
  maxActiveTurns: 200,
}

export interface Ids {
  readonly trace: () => string
  readonly span: () => string
}

/**
 * Follows the events of every session and returns a finished turn when one ends. Events for a turn that began before
 * the plugin was listening are ignored, because their start is unknown.
 */
export function createTracker(ids: Ids, config: Limits = limits) {
  const turns = new Map<string, Turn>()

  const finish = (
    turn: Turn,
    event: { readonly at: number; readonly outcome: Outcome; readonly error?: ErrorInfo; readonly reason?: string },
  ): FinishedTurn => ({
    ...turn,
    endedAt: event.at,
    outcome: event.outcome,
    ...(event.error === undefined ? {} : { error: event.error }),
    ...(event.reason === undefined ? {} : { reason: event.reason }),
  })

  const apply = (event: TraceEvent): FinishedTurn | undefined => {
    if (event.type === "session.deleted") {
      turns.delete(event.sessionID)
      return undefined
    }
    if (event.type === "turn.started") {
      const previous = turns.get(event.sessionID)
      turns.delete(event.sessionID)
      if (turns.size >= config.maxActiveTurns) {
        const oldest = turns.keys().next()
        if (!oldest.done) turns.delete(oldest.value)
      }
      turns.set(event.sessionID, {
        traceId: ids.trace(),
        rootId: ids.span(),
        sessionID: event.sessionID,
        startedAt: event.at,
        ...(event.directory === undefined ? {} : { directory: event.directory }),
        steps: [],
        dropped: 0,
      })
      // A turn that never reported its end is closed rather than lost.
      return previous === undefined
        ? undefined
        : finish(previous, { at: event.at, outcome: "interrupted", reason: "restarted" })
    }

    const turn = turns.get(event.sessionID)
    if (turn === undefined) return undefined
    if (event.type === "turn.ended") {
      turns.delete(event.sessionID)
      return finish(turn, event)
    }

    if (event.type === "step.started") {
      if (turn.steps.length >= config.maxSteps) {
        turn.dropped++
        return undefined
      }
      turn.steps.push({
        id: ids.span(),
        messageID: event.messageID,
        index: turn.steps.length + 1,
        agent: event.agent,
        provider: event.provider,
        model: event.model,
        ...(event.variant === undefined ? {} : { variant: event.variant }),
        startedAt: event.startedAt,
        tools: [],
      })
      return undefined
    }

    const step = turn.steps.find((item) => item.messageID === event.messageID)
    if (step === undefined) return undefined
    if (event.type === "step.first-token") step.firstTokenAt = event.at
    else if (event.type === "step.streamed") step.streamedAt = event.at
    else if (event.type === "step.ended") {
      step.endedAt = event.at
      step.finish = event.finish
      step.usage = event.usage
      step.cost = event.cost
    } else if (event.type === "step.failed") {
      step.endedAt = event.at
      step.error = event.error
      if (event.usage !== undefined) step.usage = event.usage
      if (event.cost !== undefined) step.cost = event.cost
    } else if (event.type === "tool.input") {
      if (step.tools.some((tool) => tool.callID === event.callID)) return undefined
      if (step.tools.length >= config.maxToolsPerStep) {
        turn.dropped++
        return undefined
      }
      step.tools.push({
        id: ids.span(),
        callID: event.callID,
        name: event.name,
        startedAt: event.at,
        status: "running",
      })
    } else {
      const tool = step.tools.find((item) => item.callID === event.callID)
      if (tool === undefined) return undefined
      // The call starts running when its input is complete, not while the model is still writing it.
      if (event.type === "tool.called") tool.startedAt = event.at
      else {
        tool.endedAt = event.at
        tool.status = event.type === "tool.succeeded" ? "ok" : "error"
        if (event.type === "tool.failed") tool.error = event.error
      }
    }
    return undefined
  }

  return { apply, active: () => turns.size }
}

export type Tracker = ReturnType<typeof createTracker>
