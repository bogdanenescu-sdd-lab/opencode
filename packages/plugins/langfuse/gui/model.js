// Pure: figures in, the text and tone of every line out. The panel and the settings page only place what this
// decides, so what they say is tested without a window (test/gui-model.test.ts). Times stay timestamps: the panel
// writes them with the app's I18n service, in the user's language and time zone.

const format = require("./format.js")

/** @typedef {"ok" | "warning" | "error" | "muted"} Tone */
/** @typedef {{ text: string, tone: Tone }} Line */
/**
 * @typedef {{
 *   key: string, mark: string, tone: Tone, outcome: string, startedAt: number, took: string, facts: string,
 *   models: string, url?: string, traceId: string, rating?: "good" | "bad", canRate: boolean
 * }} TurnLine
 */
/**
 * @typedef {{
 *   state: "loading" | "unavailable" | "ready",
 *   connection?: Line, detail?: string, message?: string, delivery?: string, problem?: Line,
 *   totals?: { headline: string, tokens: string, timing: string, errors?: string,
 *              coverage: { source: "live" | "history", since: number } },
 *   turns: TurnLine[], empty?: string, sessionUrl?: string
 * }} PanelModel
 */
/** @typedef {{ key: string, title: string, value: string, tone: Tone }} SettingsRow */

/** @type {Record<LangfuseTurnRow["outcome"], string>} */
const outcomeText = {
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  interrupted: "Interrupted",
}

/**
 * @param {{ summary: LangfuseSummary | null | undefined, status: LangfuseStatus | undefined,
 *           unavailable: boolean, now: number }} input
 * @returns {PanelModel}
 */
function panelModel(input) {
  const summary = input.summary
  const status = input.status
  if (input.unavailable) return { state: "unavailable", turns: [] }
  if (status === undefined) return { state: "loading", turns: [] }
  const problem = format.deliveryProblem(status)
  const totals = summary === null || summary === undefined ? undefined : summary.totals
  /** @type {PanelModel} */
  const model = {
    state: "ready",
    connection: format.connectionLine(status),
    detail: [
      status.host,
      ...(status.projectName === undefined ? [] : [`project ${status.projectName}`]),
      ...(status.environment === "" ? [] : [`environment ${status.environment}`]),
    ]
      .filter((part) => part !== "")
      .join(" · "),
    delivery: format.deliveryLine(status),
    turns: summary === null || summary === undefined ? [] : summary.turns.map((row) => turnLine(row, input.now)),
  }
  if (status.message !== undefined) model.message = status.message
  if (problem !== undefined) model.problem = problem
  if (summary !== null && summary !== undefined && totals !== undefined) model.totals = totalsLines(summary, totals)
  if (summary === null) model.empty = "No turns have been recorded for this session yet."
  if (summary !== null && summary !== undefined && summary.url !== undefined) model.sessionUrl = summary.url
  return model
}

/** @param {LangfuseSummary} summary @param {LangfuseTotals} totals */
function totalsLines(summary, totals) {
  const cost = format.money(totals.cost)
  const errors = [
    ...(totals.failedTurns > 0 ? [format.plural(totals.failedTurns, "failed turn")] : []),
    ...(totals.stepErrors > 0 ? [format.plural(totals.stepErrors, "model call error")] : []),
    ...(totals.toolErrors > 0 ? [format.plural(totals.toolErrors, "tool error")] : []),
  ]
  const lines = {
    headline: [
      format.plural(totals.turns, "turn"),
      format.plural(totals.steps, "model call"),
      format.plural(totals.toolCalls, "tool call"),
      ...(totals.compactions > 0 ? [format.plural(totals.compactions, "compaction")] : []),
    ].join(" · "),
    tokens: format.tokensLine(totals.tokens),
    timing: [
      `${format.duration(totals.durationMs)} in turns`,
      ...(summary.averageFirstTokenMs === undefined
        ? []
        : [`${format.compact(summary.averageFirstTokenMs)} ms to first token`]),
      ...(summary.averageStepMs === undefined ? [] : [`${format.duration(summary.averageStepMs)} per model call`]),
      ...(cost === undefined ? [] : [cost]),
    ].join(" · "),
    coverage: {
      source: /** @type {"live" | "history"} */ (summary.source === "history" ? "history" : "live"),
      since: summary.since,
    },
  }
  return errors.length === 0 ? lines : Object.assign(lines, { errors: errors.join(" · ") })
}

/** @param {LangfuseTurnRow} row @param {number} now @returns {TurnLine} */
function turnLine(row, now) {
  const mark = format.outcomeMark(row.outcome)
  const cost = format.money(row.cost)
  /** @type {TurnLine} */
  const line = {
    key: `${row.traceId}:${row.startedAt}`,
    mark: mark.mark,
    tone: mark.tone,
    outcome: outcomeText[row.outcome],
    startedAt: row.startedAt,
    took: format.duration(row.outcome === "running" ? Math.max(0, now - row.startedAt) : row.durationMs),
    facts: [
      format.plural(row.steps, "call"),
      format.plural(row.toolCalls, "tool"),
      `${format.compact(format.totalTokens(row.tokens))} tokens`,
      ...(cost === undefined ? [] : [cost]),
      ...(row.errors > 0 ? [format.plural(row.errors, "error")] : []),
    ].join(" · "),
    models: `${row.subagent ? "subagent " : ""}${row.models.join(", ")}`.trim(),
    traceId: row.traceId,
    canRate: row.outcome !== "running",
  }
  if (row.url !== undefined) line.url = row.url
  if (row.rating !== undefined) line.rating = row.rating
  return line
}

/** The rows of the settings page. @param {LangfuseStatus | undefined} status @returns {SettingsRow[]} */
function settingsRows(status) {
  if (status === undefined) return []
  const connection = format.connectionLine(status)
  const problem = format.deliveryProblem(status)
  /** @type {SettingsRow[]} */
  const rows = [{ key: "connection", title: "Connection", value: connection.text, tone: connection.tone }]
  if (status.message !== undefined)
    rows.push({ key: "message", title: "Details", value: status.message, tone: "muted" })
  if (status.host !== "") rows.push({ key: "host", title: "Langfuse", value: status.host, tone: "muted" })
  if (status.projectName !== undefined)
    rows.push({ key: "project", title: "Project", value: status.projectName, tone: "muted" })
  if (status.environment !== "")
    rows.push({ key: "environment", title: "Environment", value: status.environment, tone: "muted" })
  rows.push({
    key: "content",
    title: "Prompts and answers",
    value: status.captureContent ? "Sent to Langfuse" : "Not sent",
    tone: "muted",
  })
  rows.push({ key: "delivery", title: "Delivery", value: format.deliveryLine(status), tone: "muted" })
  if (problem !== undefined) rows.push({ key: "problem", title: "Problem", value: problem.text, tone: problem.tone })
  if (status.delivery.lastError !== undefined)
    rows.push({ key: "last-error", title: "Last error", value: status.delivery.lastError, tone: "warning" })
  return rows
}

module.exports = { panelModel, settingsRows }
