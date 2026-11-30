import type { Summary, Totals, TurnRow } from "../../rpc.js"
import type { FinishedTurn, StepSpan, Turn } from "../../shared/turns.js"

// Pure: turns in, figures out. A turn's figures are read from the same model the trace is built from, so what the
// screens show matches what Langfuse holds.

export type Row = Omit<TurnRow, "url">
type Tokens = Totals["tokens"]

export interface SummaryLimits {
  /** Turns kept in the list for each session. Totals keep counting past this. */
  readonly maxTurnsPerSession: number
  /** Sessions remembered. The least recently updated is forgotten past this. */
  readonly maxSessions: number
}

export const summaryLimits: SummaryLimits = { maxTurnsPerSession: 50, maxSessions: 200 }

const noTokens = (): Tokens => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
export const noTotals = (): Totals => ({
  turns: 0,
  steps: 0,
  toolCalls: 0,
  compactions: 0,
  failedTurns: 0,
  interruptedTurns: 0,
  stepErrors: 0,
  toolErrors: 0,
  cost: 0,
  tokens: noTokens(),
  durationMs: 0,
})

export const addTokens = (left: Tokens, right: Partial<Tokens> | undefined): Tokens => ({
  input: left.input + (right?.input ?? 0),
  output: left.output + (right?.output ?? 0),
  reasoning: left.reasoning + (right?.reasoning ?? 0),
  cacheRead: left.cacheRead + (right?.cacheRead ?? 0),
  cacheWrite: left.cacheWrite + (right?.cacheWrite ?? 0),
})

export interface Figures {
  readonly row: Row
  readonly stepErrors: number
  readonly toolErrors: number
  readonly compactions: number
  /** Milliseconds to the first token, per model call that reported one. */
  readonly firstToken: ReadonlyArray<number>
  /** Milliseconds each model call took. */
  readonly stepTime: ReadonlyArray<number>
}

/** Everything a summary says about one turn, finished or still running. */
function figures(turn: Turn | FinishedTurn, now: number): Figures {
  const finished = "endedAt" in turn
  const tools = turn.steps.flatMap((step) => step.tools)
  const stepErrors = turn.steps.filter((step) => step.error !== undefined).length
  const toolErrors = tools.filter((tool) => tool.status === "error").length
  const compactionErrors = turn.compactions.filter((compaction) => compaction.error !== undefined).length
  const tokens = [
    ...turn.steps.map((step) => step.usage),
    ...turn.compactions.map((item) => item.usage),
  ].reduce<Tokens>((sum, usage) => addTokens(sum, usage), noTokens())
  const cost = [...turn.steps.map((step) => step.cost), ...turn.compactions.map((item) => item.cost)].reduce<number>(
    (sum, value) => sum + (value ?? 0),
    0,
  )
  const agent = turn.steps[0]?.agent
  return {
    row: {
      traceId: turn.link?.traceId ?? turn.traceId,
      startedAt: turn.startedAt,
      ...(finished ? { endedAt: turn.endedAt } : {}),
      outcome: finished ? turn.outcome : "running",
      durationMs: Math.max(0, (finished ? turn.endedAt : now) - turn.startedAt),
      ...(agent === undefined ? {} : { agent }),
      models: [...new Set(turn.steps.map((step) => step.model))],
      steps: turn.steps.length,
      toolCalls: tools.length,
      errors: stepErrors + toolErrors + compactionErrors,
      cost,
      tokens,
      subagent: turn.link !== undefined,
    },
    stepErrors,
    toolErrors,
    compactions: turn.compactions.length,
    firstToken: turn.steps.flatMap((step) =>
      step.firstTokenAt === undefined ? [] : [Math.max(0, step.firstTokenAt - step.startedAt)],
    ),
    stepTime: turn.steps.flatMap(stepDuration),
  }
}

/** A model call lasts until its response has been read. One that never finished has no duration. */
function stepDuration(step: StepSpan) {
  const end = step.streamedAt ?? step.endedAt
  return end === undefined ? [] : [Math.max(0, end - step.startedAt)]
}

export function add(totals: Totals, input: Figures): Totals {
  return {
    turns: totals.turns + 1,
    steps: totals.steps + input.row.steps,
    toolCalls: totals.toolCalls + input.row.toolCalls,
    compactions: totals.compactions + input.compactions,
    failedTurns: totals.failedTurns + (input.row.outcome === "failed" ? 1 : 0),
    interruptedTurns: totals.interruptedTurns + (input.row.outcome === "interrupted" ? 1 : 0),
    stepErrors: totals.stepErrors + input.stepErrors,
    toolErrors: totals.toolErrors + input.toolErrors,
    cost: totals.cost + input.row.cost,
    tokens: addTokens(totals.tokens, input.row.tokens),
    durationMs: totals.durationMs + input.row.durationMs,
  }
}

export interface Sample {
  readonly sum: number
  readonly count: number
}
export const sample = (current: Sample, values: ReadonlyArray<number>): Sample => ({
  sum: current.sum + values.reduce((sum, value) => sum + value, 0),
  count: current.count + values.length,
})
export const mean = (value: Sample) => (value.count === 0 ? undefined : Math.round(value.sum / value.count))

interface SessionState {
  totals: Totals
  firstToken: Sample
  stepTime: Sample
  /** Newest first. */
  turns: Row[]
}

export type SummaryData = Omit<Summary, "url" | "turns"> & { readonly turns: ReadonlyArray<Row> }

/** Keeps each session's figures: totals from every finished turn, and a list of the latest ones. */
export function createSummaries(since: number, config: SummaryLimits = summaryLimits) {
  const sessions = new Map<string, SessionState>()

  const record = (turn: FinishedTurn) => {
    const input = figures(turn, turn.endedAt)
    const state = sessions.get(turn.sessionID) ?? {
      totals: noTotals(),
      firstToken: { sum: 0, count: 0 },
      stepTime: { sum: 0, count: 0 },
      turns: [],
    }
    state.totals = add(state.totals, input)
    state.firstToken = sample(state.firstToken, input.firstToken)
    state.stepTime = sample(state.stepTime, input.stepTime)
    state.turns = [input.row, ...state.turns].slice(0, config.maxTurnsPerSession)
    // Touching a session makes it the newest, so the one forgotten past the limit is the longest idle.
    sessions.delete(turn.sessionID)
    sessions.set(turn.sessionID, state)
    while (sessions.size > config.maxSessions) {
      const oldest = sessions.keys().next()
      if (!oldest.done) sessions.delete(oldest.value)
    }
  }

  /** The session's figures now, with its running turn, if it has one, counted in. Nothing if it was never seen. */
  const get = (sessionID: string, active: Turn | undefined, now: number): SummaryData | undefined => {
    const state = sessions.get(sessionID)
    if (state === undefined && active === undefined) return undefined
    const running = active === undefined ? undefined : figures(active, now)
    const totals = running === undefined ? (state?.totals ?? noTotals()) : add(state?.totals ?? noTotals(), running)
    const firstToken =
      running === undefined ? state?.firstToken : sample(state?.firstToken ?? { sum: 0, count: 0 }, running.firstToken)
    const stepTime =
      running === undefined ? state?.stepTime : sample(state?.stepTime ?? { sum: 0, count: 0 }, running.stepTime)
    const averageFirstTokenMs = firstToken === undefined ? undefined : mean(firstToken)
    const averageStepMs = stepTime === undefined ? undefined : mean(stepTime)
    return {
      sessionID,
      running: active !== undefined,
      source: "live",
      totals,
      ...(averageFirstTokenMs === undefined ? {} : { averageFirstTokenMs }),
      ...(averageStepMs === undefined ? {} : { averageStepMs }),
      turns: [...(running === undefined ? [] : [running.row]), ...(state?.turns ?? [])].slice(
        0,
        config.maxTurnsPerSession,
      ),
      since,
    }
  }

  return { record, get }
}

export type Summaries = ReturnType<typeof createSummaries>
