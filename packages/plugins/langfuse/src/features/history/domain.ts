import type { Observation } from "../../shared/langfuse-api.js"
import {
  add,
  mean,
  noTotals,
  sample,
  type Figures,
  type Row,
  type Sample,
  type SummaryData,
  type SummaryLimits,
  summaryLimits,
} from "../summary/domain.js"

// Pure: what Langfuse holds for a session in, the same figures the live summary has out. The mapping is the reverse
// of the trace export: a turn is an AGENT observation named `turn` (or `subagent ...`), a model call a GENERATION
// named `step N`, a compaction a GENERATION named `compaction`, and a tool call a TOOL.

type Outcome = Exclude<Row["outcome"], "running">

/** The figures of a session read from its observations. Nothing when none of them is a turn. */
export function summaryFromObservations(
  sessionID: string,
  observations: ReadonlyArray<Observation>,
  limits: SummaryLimits = summaryLimits,
): SummaryData | undefined {
  const byId = new Map(observations.map((observation) => [observation.id, observation]))
  const isTurn = (observation: Observation) =>
    observation.type.toUpperCase() === "AGENT" &&
    (observation.name === "turn" || observation.name.startsWith("subagent"))

  // Each observation belongs to the nearest turn above it, so a subagent's calls are not counted for its parent.
  const owner = (observation: Observation): Observation | undefined => {
    const seen = new Set<string>()
    let current = observation.parentObservationId === null ? undefined : byId.get(observation.parentObservationId)
    while (current !== undefined && !seen.has(current.id)) {
      if (isTurn(current)) return current
      seen.add(current.id)
      current = current.parentObservationId === null ? undefined : byId.get(current.parentObservationId)
    }
    return undefined
  }
  const children = Map.groupBy(
    observations.flatMap((observation) => {
      const turn = owner(observation)
      return turn === undefined ? [] : [{ turn: turn.id, observation }]
    }),
    (entry) => entry.turn,
  )

  const turns = observations
    .filter(isTurn)
    .map((turn) =>
      figures(
        turn,
        (children.get(turn.id) ?? []).map((entry) => entry.observation),
      ),
    )
    .sort((left, right) => right.row.startedAt - left.row.startedAt)
  if (turns.length === 0) return undefined

  const totals = turns.reduce((sum, turn) => add(sum, turn), noTotals())
  const empty: Sample = { sum: 0, count: 0 }
  const firstToken = mean(turns.reduce((sum, turn) => sample(sum, turn.firstToken), empty))
  const stepTime = mean(turns.reduce((sum, turn) => sample(sum, turn.stepTime), empty))
  return {
    sessionID,
    running: false,
    source: "history",
    totals,
    ...(firstToken === undefined ? {} : { averageFirstTokenMs: firstToken }),
    ...(stepTime === undefined ? {} : { averageStepMs: stepTime }),
    turns: turns.slice(0, limits.maxTurnsPerSession).map((turn) => turn.row),
    since: Math.min(...turns.map((turn) => turn.row.startedAt)),
  }
}

function figures(turn: Observation, inside: ReadonlyArray<Observation>): Figures {
  const type = (observation: Observation) => observation.type.toUpperCase()
  const steps = inside.filter((item) => type(item) === "GENERATION" && item.name !== "compaction")
  const compactions = inside.filter((item) => type(item) === "GENERATION" && item.name === "compaction")
  const tools = inside.filter((item) => type(item) === "TOOL")
  const failed = (items: ReadonlyArray<Observation>) => items.filter((item) => item.level === "ERROR").length
  const stepErrors = failed(steps)
  const toolErrors = failed(tools)
  const started = Date.parse(turn.startTime)
  const ended = turn.endTime === null ? undefined : Date.parse(turn.endTime)
  const model = (item: Observation) =>
    item.model === undefined || item.model === null ? [] : item.model === "" ? [] : [item.model]
  const spent = [...steps, ...compactions]
  const agent = turn.metadata.agent
  return {
    row: {
      traceId: turn.traceId,
      startedAt: started,
      ...(ended === undefined ? {} : { endedAt: ended }),
      outcome: outcome(turn),
      durationMs: ended === undefined ? 0 : Math.max(0, ended - started),
      ...(typeof agent === "string" ? { agent } : {}),
      models: [...new Set(steps.flatMap(model))],
      steps: steps.length,
      toolCalls: tools.length,
      errors: stepErrors + toolErrors + failed(compactions),
      cost: spent.reduce((sum, item) => sum + (item.totalCost ?? 0), 0),
      tokens: spent.reduce(
        (sum, item) => ({
          input: sum.input + (item.usageDetails.input ?? 0),
          output: sum.output + (item.usageDetails.output ?? 0),
          reasoning: sum.reasoning + (item.usageDetails.reasoning ?? 0),
          cacheRead: sum.cacheRead + (item.usageDetails.cache_read ?? 0),
          cacheWrite: sum.cacheWrite + (item.usageDetails.cache_write ?? 0),
        }),
        { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      ),
      subagent: turn.name.startsWith("subagent"),
    },
    stepErrors,
    toolErrors,
    compactions: compactions.length,
    firstToken: steps.flatMap((item) =>
      item.timeToFirstToken === null ? [] : [Math.round(item.timeToFirstToken * 1000)],
    ),
    stepTime: steps.flatMap((item) => (item.latency === null ? [] : [Math.round(item.latency * 1000)])),
  }
}

// The export writes the outcome as metadata and marks failures and interruptions with the level, so a trace written
// by another version of the plugin is still read.
function outcome(turn: Observation): Outcome {
  const written = turn.metadata.outcome
  if (written === "succeeded" || written === "failed" || written === "interrupted") return written
  return turn.level === "ERROR" ? "failed" : turn.level === "WARNING" ? "interrupted" : "succeeded"
}
