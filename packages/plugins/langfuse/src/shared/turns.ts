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

/** What is known about a failure. The message can echo prompts or file contents, so it is only present when content capture is on. */
export interface ErrorInfo {
  readonly type: string
  readonly status?: number
  readonly message?: string
}

/** One piece of what a model call was given: a prompt, or the result of a tool call. Only present with content capture. */
export interface InputItem {
  readonly role: "user" | "synthetic" | "tool"
  readonly name?: string
  readonly text: string
}

/** Where a turn that belongs to another session's trace hangs: the tool call that started it. */
export interface Link {
  readonly traceId: string
  readonly spanId: string
  /** The session that owns the trace. */
  readonly sessionID: string
}

export interface AutomationInfo {
  readonly id: string
  readonly name: string
  readonly run?: number
  readonly late?: boolean
}

/** A compaction: the model summarizing the conversation so far, with its own tokens and cost. */
export interface CompactionSpan {
  readonly id: string
  readonly reason: "auto" | "manual"
  readonly startedAt: number
  endedAt?: number
  model?: { readonly provider: string; readonly id: string }
  usage?: Usage
  cost?: number
  error?: ErrorInfo
  /** The summary. Only with content capture. */
  output?: string
}

export interface ToolSpan {
  readonly id: string
  readonly callID: string
  readonly name: string
  startedAt: number
  endedAt?: number
  status: "running" | "ok" | "error"
  error?: ErrorInfo
  /** The call's input as JSON text, and its result. Only with content capture. */
  input?: string
  output?: string
  /** The session this call started, for a call that starts a subagent. */
  child?: string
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
  /** What was new for the model since its previous call: prompts and tool results. Only with content capture. */
  input?: InputItem[]
  /** What the model wrote. Only with content capture. */
  output?: string
  readonly tools: ToolSpan[]
}

export interface Turn {
  readonly traceId: string
  readonly rootId: string
  readonly sessionID: string
  readonly startedAt: number
  readonly directory?: string
  readonly steps: StepSpan[]
  /** Model calls, tool calls and content left out because a limit was reached. */
  dropped: number
  /** Prompts delivered during the turn. Only with content capture. */
  readonly prompts: string[]
  /** Prompts and tool results the next model call will be given. */
  readonly pending: InputItem[]
  /** Characters of content kept so far, against the per-turn budget. */
  contentChars: number
  readonly compactions: CompactionSpan[]
  /** The session that started this one, when it has a parent. */
  readonly parentSessionID?: string
  /** Set when this turn belongs to another session's trace. */
  link?: Link
  automation?: AutomationInfo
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
  | { readonly type: "session.created"; readonly parentID?: string }
  | { readonly type: "automation.run"; readonly automation: AutomationInfo }
  | { readonly type: "compaction.started"; readonly reason: "auto" | "manual" }
  | {
      readonly type: "compaction.ended"
      readonly model?: { readonly provider: string; readonly id: string }
      readonly usage?: Usage
      readonly cost?: number
      readonly output?: string
    }
  | { readonly type: "compaction.failed"; readonly error: ErrorInfo; readonly usage?: Usage; readonly cost?: number }
  | {
      readonly type: "prompt.enqueued"
      readonly inboxID: string
      readonly source: "user" | "synthetic"
      readonly text: string
    }
  | { readonly type: "prompt.delivered"; readonly inboxID: string }
  | { readonly type: "prompt.cancelled"; readonly inboxID: string }
  | { readonly type: "step.text"; readonly messageID: string; readonly text: string }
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
  | { readonly type: "tool.called"; readonly messageID: string; readonly callID: string; readonly input?: string }
  | {
      readonly type: "tool.succeeded"
      readonly messageID: string
      readonly callID: string
      readonly output?: string
      /** The session the tool started, when its result says so. */
      readonly child?: string
    }
  | {
      readonly type: "tool.failed"
      readonly messageID: string
      readonly callID: string
      readonly error: ErrorInfo
      readonly output?: string
    }
  | { readonly type: "session.deleted" }
)

export interface Limits {
  readonly maxSteps: number
  readonly maxToolsPerStep: number
  readonly maxActiveTurns: number
  /** Characters of prompts, answers and tool input and output kept per turn. */
  readonly maxTurnContentChars: number
  /** Prompts waiting to be delivered that are remembered at once. */
  readonly maxPendingPrompts: number
  readonly maxCompactionsPerTurn: number
  /** Parent links, subagent links and automation marks remembered across turns. */
  readonly maxRememberedSessions: number
}

export const limits: Limits = {
  /** Model calls kept per turn. */
  maxSteps: 500,
  maxToolsPerStep: 200,
  /** Turns tracked at once. The oldest is forgotten past this, so a missed end can't grow memory without bound. */
  maxActiveTurns: 200,
  maxTurnContentChars: 1_000_000,
  maxPendingPrompts: 500,
  maxCompactionsPerTurn: 20,
  maxRememberedSessions: 2_000,
}

/**
 * Makes trace and span IDs. Each call names what the ID is for, from what every copy of the plugin sees alike, so
 * copies that share one source give the same turn the same IDs.
 */
export interface Ids {
  readonly trace: (key: string) => string
  readonly span: (key: string) => string
}

/**
 * Follows the events of every session and returns a finished turn when one ends. Events for a turn that began before
 * the plugin was listening are ignored, because their start is unknown.
 */
export function createTracker(ids: Ids, config: Limits = limits) {
  const turns = new Map<string, Turn>()
  /** Prompts waiting to be delivered, by session and inbox item. Delivery says which one reached the model. */
  const prompts = new Map<string, { readonly source: "user" | "synthetic"; readonly text: string }>()
  /** Prompts delivered before their turn was seen to start. */
  const early = new Map<string, InputItem[]>()
  /** The parent of each session that has one. */
  const parents = new Map<string, string>()
  /** Where each subagent session belongs: the tool call that started it. */
  const links = new Map<string, Link>()
  const automations = new Map<string, AutomationInfo>()

  /** Adds to a map that forgets its oldest entries, so remembering sessions cannot grow memory without bound. */
  const remember = <V>(map: Map<string, V>, key: string, value: V) => {
    map.delete(key)
    map.set(key, value)
    while (map.size > config.maxRememberedSessions) {
      const oldest = map.keys().next()
      if (!oldest.done) map.delete(oldest.value)
    }
  }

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

  /** Keeps content only while the turn is under its budget. What doesn't fit is counted as dropped. */
  const keep = (turn: Turn, text: string | undefined) => {
    if (text === undefined) return undefined
    if (turn.contentChars + text.length > config.maxTurnContentChars) {
      turn.dropped++
      return undefined
    }
    turn.contentChars += text.length
    return text
  }

  const deliver = (turn: Turn, item: InputItem) => {
    const text = keep(turn, item.text)
    if (text === undefined) return
    turn.prompts.push(text)
    turn.pending.push({ ...item, text })
  }

  /**
   * A subagent that starts before its parent's tool call has reported it can still be placed when exactly one
   * subagent call is running in the parent, which is the usual case.
   */
  const guessLink = (parentID: string | undefined): Link | undefined => {
    const parent = parentID === undefined ? undefined : turns.get(parentID)
    if (parent === undefined) return undefined
    const running = parent.steps.flatMap((step) =>
      step.tools.filter((tool) => tool.name === "subagent" && tool.status === "running" && tool.child === undefined),
    )
    const only = running.length === 1 ? running[0] : undefined
    return only === undefined ? undefined : { traceId: parent.traceId, spanId: only.id, sessionID: parent.sessionID }
  }

  const apply = (event: TraceEvent): FinishedTurn | undefined => {
    if (event.type === "session.deleted") {
      turns.delete(event.sessionID)
      early.delete(event.sessionID)
      parents.delete(event.sessionID)
      links.delete(event.sessionID)
      automations.delete(event.sessionID)
      return undefined
    }
    if (event.type === "session.created") {
      if (event.parentID !== undefined) remember(parents, event.sessionID, event.parentID)
      return undefined
    }
    if (event.type === "automation.run") {
      remember(automations, event.sessionID, event.automation)
      const active = turns.get(event.sessionID)
      if (active !== undefined) active.automation = event.automation
      return undefined
    }
    if (event.type === "prompt.enqueued") {
      prompts.set(`${event.sessionID}:${event.inboxID}`, { source: event.source, text: event.text })
      while (prompts.size > config.maxPendingPrompts) {
        const oldest = prompts.keys().next()
        if (!oldest.done) prompts.delete(oldest.value)
      }
      return undefined
    }
    if (event.type === "prompt.cancelled") {
      prompts.delete(`${event.sessionID}:${event.inboxID}`)
      return undefined
    }
    if (event.type === "prompt.delivered") {
      const key = `${event.sessionID}:${event.inboxID}`
      const prompt = prompts.get(key)
      if (prompt === undefined) return undefined
      prompts.delete(key)
      const turn = turns.get(event.sessionID)
      const item: InputItem = { role: prompt.source, text: prompt.text }
      if (turn !== undefined) deliver(turn, item)
      else early.set(event.sessionID, [...(early.get(event.sessionID) ?? []), item].slice(-20))
      return undefined
    }
    if (event.type === "turn.started") {
      const previous = turns.get(event.sessionID)
      turns.delete(event.sessionID)
      if (turns.size >= config.maxActiveTurns) {
        const oldest = turns.keys().next()
        if (!oldest.done) turns.delete(oldest.value)
      }
      const parentSessionID = parents.get(event.sessionID)
      const link = links.get(event.sessionID) ?? guessLink(parentSessionID)
      const automation = automations.get(event.sessionID)
      const turn: Turn = {
        traceId: ids.trace(`turn:${event.sessionID}:${event.at}`),
        rootId: ids.span(`root:${event.sessionID}:${event.at}`),
        sessionID: event.sessionID,
        startedAt: event.at,
        ...(event.directory === undefined ? {} : { directory: event.directory }),
        steps: [],
        dropped: 0,
        prompts: [],
        pending: [],
        contentChars: 0,
        compactions: [],
        ...(parentSessionID === undefined ? {} : { parentSessionID }),
        ...(link === undefined ? {} : { link }),
        ...(automation === undefined ? {} : { automation }),
      }
      turns.set(event.sessionID, turn)
      for (const item of early.get(event.sessionID) ?? []) deliver(turn, item)
      early.delete(event.sessionID)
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

    if (event.type === "compaction.started") {
      if (turn.compactions.length >= config.maxCompactionsPerTurn) turn.dropped++
      else
        turn.compactions.push({
          id: ids.span(`compaction:${event.sessionID}:${event.at}`),
          reason: event.reason,
          startedAt: event.at,
        })
      return undefined
    }
    if (event.type === "compaction.ended" || event.type === "compaction.failed") {
      const compaction = turn.compactions.findLast((item) => item.endedAt === undefined)
      if (compaction === undefined) return undefined
      compaction.endedAt = event.at
      if (event.usage !== undefined) compaction.usage = event.usage
      if (event.cost !== undefined) compaction.cost = event.cost
      if (event.type === "compaction.failed") compaction.error = event.error
      else {
        if (event.model !== undefined) compaction.model = event.model
        const output = keep(turn, event.output)
        if (output !== undefined) compaction.output = output
      }
      return undefined
    }

    if (event.type === "step.started") {
      if (turn.steps.length >= config.maxSteps) {
        turn.dropped++
        return undefined
      }
      const input = turn.pending.splice(0)
      turn.steps.push({
        id: ids.span(`step:${event.messageID}`),
        messageID: event.messageID,
        index: turn.steps.length + 1,
        agent: event.agent,
        provider: event.provider,
        model: event.model,
        ...(event.variant === undefined ? {} : { variant: event.variant }),
        startedAt: event.startedAt,
        ...(input.length === 0 ? {} : { input }),
        tools: [],
      })
      return undefined
    }

    const step = turn.steps.find((item) => item.messageID === event.messageID)
    if (step === undefined) return undefined
    if (event.type === "step.first-token") step.firstTokenAt = event.at
    else if (event.type === "step.streamed") step.streamedAt = event.at
    else if (event.type === "step.text") {
      const text = keep(turn, event.text)
      if (text !== undefined) step.output = step.output === undefined ? text : `${step.output}\n\n${text}`
    } else if (event.type === "step.ended") {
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
        id: ids.span(`tool:${event.callID}`),
        callID: event.callID,
        name: event.name,
        startedAt: event.at,
        status: "running",
      })
    } else {
      const tool = step.tools.find((item) => item.callID === event.callID)
      if (tool === undefined) return undefined
      // The call starts running when its input is complete, not while the model is still writing it.
      if (event.type === "tool.called") {
        tool.startedAt = event.at
        const input = keep(turn, event.input)
        if (input !== undefined) tool.input = input
      } else {
        tool.endedAt = event.at
        tool.status = event.type === "tool.succeeded" ? "ok" : "error"
        if (event.type === "tool.failed") tool.error = event.error
        if (event.type === "tool.succeeded" && event.child !== undefined && tool.name === "subagent") {
          // The result names the session the call started, so that session's turns belong under this call.
          tool.child = event.child
          const link: Link = { traceId: turn.traceId, spanId: tool.id, sessionID: turn.sessionID }
          remember(links, event.child, link)
          const running = turns.get(event.child)
          if (running !== undefined && running.link === undefined) running.link = link
        }
        const output = keep(turn, event.output)
        if (output !== undefined) {
          tool.output = output
          // The next model call is given this result.
          turn.pending.push({ role: "tool", name: tool.name, text: output })
        }
      }
    }
    return undefined
  }

  /** Ends every turn still running, for when the plugin is stopping and their end will never be seen. */
  const closeAll = (at: number, reason: string): FinishedTurn[] => {
    const open = [...turns.values()]
    turns.clear()
    return open.map((turn) => finish(turn, { at, outcome: "interrupted", reason }))
  }

  return {
    apply,
    closeAll,
    active: () => turns.size,
    current: (sessionID: string): Turn | undefined => turns.get(sessionID),
  }
}

export type Tracker = ReturnType<typeof createTracker>
