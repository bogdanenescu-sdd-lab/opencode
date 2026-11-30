import type { Status, Summary, TurnRow } from "../../rpc.js"
import {
  clock,
  coverage,
  compact,
  connectionLine,
  deliveryLine,
  deliveryProblem,
  duration,
  money,
  outcomeMark,
  plural,
  tokensLine,
  totalTokens,
  type Tone,
} from "../../shared/presentation/format.js"

// Pure: figures in, the text and tone of every line out. The panel and the settings page only place what this decides,
// so what they say is tested without a window.

export interface Line {
  readonly text: string
  readonly tone: Tone
}

export interface TurnLine {
  readonly key: string
  readonly mark: string
  readonly tone: Tone
  /** What the mark means, for screen readers. */
  readonly outcome: string
  readonly time: string
  readonly took: string
  readonly facts: string
  readonly models: string
  readonly url?: string
  readonly traceId: string
  /** How the turn was rated. Absent when it was not. */
  readonly rating?: "good" | "bad"
  /** A turn that is still running cannot be rated yet. */
  readonly canRate: boolean
}

export interface PanelModel {
  /** `loading` until the plugin has answered; `unavailable` when it did not, for instance while it loads. */
  readonly state: "loading" | "unavailable" | "ready"
  readonly connection?: Line
  /** Host, project and environment. */
  readonly detail?: string
  /** What is wrong, or why the plugin is off. */
  readonly message?: string
  readonly delivery?: string
  readonly problem?: Line
  readonly totals?: {
    readonly headline: string
    readonly tokens: string
    readonly timing: string
    readonly errors?: string
    readonly counting: string
  }
  readonly turns: ReadonlyArray<TurnLine>
  /** Shown when the plugin has seen no turn of the session. */
  readonly empty?: string
  /** All the traces of the session in Langfuse. */
  readonly sessionUrl?: string
}

const outcomeText: Record<TurnRow["outcome"], string> = {
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  interrupted: "Interrupted",
}

export function panelModel(input: {
  readonly summary: Summary | null | undefined
  readonly status: Status | undefined
  readonly unavailable: boolean
  readonly now: number
  readonly timeZone?: string
}): PanelModel {
  const { summary, status } = input
  if (input.unavailable) return { state: "unavailable", turns: [] }
  if (status === undefined) return { state: "loading", turns: [] }
  const connection = connectionLine(status)
  const problem = deliveryProblem(status)
  const totals = summary?.totals
  const errors = totals === undefined ? 0 : totals.failedTurns
  return {
    state: "ready",
    connection,
    detail: [
      status.host,
      ...(status.projectName === undefined ? [] : [`project ${status.projectName}`]),
      ...(status.environment === "" ? [] : [`environment ${status.environment}`]),
    ]
      .filter((part) => part !== "")
      .join(" · "),
    ...(status.message === undefined ? {} : { message: status.message }),
    delivery: deliveryLine(status),
    ...(problem === undefined ? {} : { problem }),
    ...(summary === null || summary === undefined || totals === undefined
      ? {}
      : {
          totals: {
            headline: `${plural(totals.turns, "turn")} · ${plural(totals.steps, "model call")} · ${plural(totals.toolCalls, "tool call")}${totals.compactions > 0 ? ` · ${plural(totals.compactions, "compaction")}` : ""}`,
            tokens: tokensLine(totals.tokens),
            timing: [
              `${duration(totals.durationMs)} in turns`,
              ...(summary.averageFirstTokenMs === undefined
                ? []
                : [`${compact(summary.averageFirstTokenMs)} ms to first token`]),
              ...(summary.averageStepMs === undefined ? [] : [`${duration(summary.averageStepMs)} per model call`]),
              ...(money(totals.cost) === undefined ? [] : [money(totals.cost) ?? ""]),
            ].join(" · "),
            ...(errors + totals.stepErrors + totals.toolErrors === 0
              ? {}
              : {
                  errors: [
                    ...(totals.failedTurns > 0 ? [plural(totals.failedTurns, "failed turn")] : []),
                    ...(totals.stepErrors > 0 ? [plural(totals.stepErrors, "model call error")] : []),
                    ...(totals.toolErrors > 0 ? [plural(totals.toolErrors, "tool error")] : []),
                  ].join(" · "),
                }),
            counting: coverage(summary, input.timeZone),
          },
        }),
    turns: (summary?.turns ?? []).map((row) => turnLine(row, input.now, input.timeZone)),
    ...(summary === null ? { empty: "No turns have been recorded for this session yet." } : {}),
    ...(summary?.url === undefined ? {} : { sessionUrl: summary.url }),
  }
}

function turnLine(row: TurnRow, now: number, timeZone: string | undefined): TurnLine {
  const { mark, tone } = outcomeMark(row.outcome)
  const cost = money(row.cost)
  return {
    key: `${row.traceId}:${row.startedAt}`,
    mark,
    tone,
    outcome: outcomeText[row.outcome],
    time: clock(row.startedAt, timeZone),
    took: duration(row.outcome === "running" ? Math.max(0, now - row.startedAt) : row.durationMs),
    facts: [
      plural(row.steps, "call"),
      plural(row.toolCalls, "tool"),
      `${compact(totalTokens(row.tokens))} tokens`,
      ...(cost === undefined ? [] : [cost]),
      ...(row.errors > 0 ? [plural(row.errors, "error")] : []),
    ].join(" · "),
    models: `${row.subagent ? "subagent " : ""}${row.models.join(", ")}`.trim(),
    ...(row.url === undefined ? {} : { url: row.url }),
    traceId: row.traceId,
    ...(row.rating === undefined ? {} : { rating: row.rating }),
    canRate: row.outcome !== "running",
  }
}

export interface SettingsRow {
  readonly key: string
  readonly title: string
  readonly value: string
  readonly tone: Tone
}

/** The rows of the settings page: the connection, what is sent, and how delivery is going. */
export function settingsRows(status: Status | undefined): ReadonlyArray<SettingsRow> {
  if (status === undefined) return []
  const connection = connectionLine(status)
  const problem = deliveryProblem(status)
  return [
    { key: "connection", title: "Connection", value: connection.text, tone: connection.tone },
    ...(status.message === undefined
      ? []
      : [{ key: "message", title: "Details", value: status.message, tone: "muted" as const }]),
    ...(status.host === "" ? [] : [{ key: "host", title: "Langfuse", value: status.host, tone: "muted" as const }]),
    ...(status.projectName === undefined
      ? []
      : [{ key: "project", title: "Project", value: status.projectName, tone: "muted" as const }]),
    ...(status.environment === ""
      ? []
      : [{ key: "environment", title: "Environment", value: status.environment, tone: "muted" as const }]),
    {
      key: "content",
      title: "Prompts and answers",
      value: status.captureContent ? "Sent to Langfuse" : "Not sent",
      tone: "muted",
    },
    { key: "delivery", title: "Delivery", value: deliveryLine(status), tone: "muted" },
    ...(problem === undefined ? [] : [{ key: "problem", title: "Problem", value: problem.text, tone: problem.tone }]),
    ...(status.delivery.lastError === undefined
      ? []
      : [{ key: "last-error", title: "Last error", value: status.delivery.lastError, tone: "warning" as const }]),
  ]
}
