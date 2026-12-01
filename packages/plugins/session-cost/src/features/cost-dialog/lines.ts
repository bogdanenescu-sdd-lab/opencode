import type { CostReport, ModelRef, ModelUsage } from "../cost-report/domain.js"
import { duration, money, percent, tokenCount } from "../cost-report/format.js"

export type Tone = "base" | "muted"

export interface Line {
  readonly text: string
  readonly tone: Tone
  readonly bold?: boolean
}

export interface ModelDetails {
  readonly name: string
  /** The model's context window, when known. */
  readonly context?: number
}

/**
 * The report as Claude Code's `/cost` lays it out: totals first, then one line per model. Pure, so the layout is
 * tested without a terminal.
 */
export function reportLines(
  report: CostReport,
  details: (model: ModelRef) => ModelDetails | undefined,
  width: number,
): Line[] {
  if (report.total.requests === 0) return [{ text: "No model requests in this session yet.", tone: "muted" }]
  const label = (model: ModelRef | undefined) =>
    model === undefined ? "compaction" : (details(model)?.name ?? `${model.providerID}/${model.id}`)
  const prompt = report.lastPrompt
  const window = prompt === undefined ? undefined : details(prompt.model)?.context
  const summary: Array<[string, string]> = [
    ["Total cost", costText(report.total)],
    ["Total duration (API)", duration(report.apiMs)],
    ["Total duration (wall)", duration(report.wallMs)],
    ...(prompt === undefined
      ? []
      : [
          [
            "Context now",
            window
              ? `${tokenCount(prompt.tokens)} of ${tokenCount(window)} tokens (${percent(prompt.tokens / window)})`
              : `${tokenCount(prompt.tokens)} tokens`,
          ] as [string, string],
        ]),
    ...(report.cacheHitRate === undefined
      ? []
      : [["Cache hit rate", percent(report.cacheHitRate)] as [string, string]]),
  ]
  const labelWidth = Math.max(...summary.map(([name]) => name.length)) + 2
  return [
    ...summary.map(([name, value]) => ({ text: `${`${name}:`.padEnd(labelWidth)}${value}`, tone: "base" as const })),
    { text: "", tone: "base" },
    { text: "Usage by model:", tone: "base", bold: true },
    // The name has a line of its own, so a long one never pushes the figures off a narrow dialog.
    ...report.models.flatMap((usage) => [
      { text: `  ${fit(label(usage.model), width - 4)}`, tone: "base" as const },
      { text: `    ${usageText(usage)}`, tone: "muted" as const },
    ]),
    ...(report.subagentSessions === 0
      ? []
      : [
          { text: "", tone: "base" as const },
          {
            text: `Includes ${report.subagentSessions} subagent session${report.subagentSessions === 1 ? "" : "s"}.`,
            tone: "muted" as const,
          },
        ]),
  ]
}

function usageText(usage: ModelUsage) {
  const tokens = usage.tokens
  return (
    [
      `${tokenCount(tokens.input)} input`,
      `${tokenCount(tokens.output)} output`,
      `${tokenCount(tokens.reasoning)} reasoning`,
      `${tokenCount(tokens.cache.read)} cache read`,
      `${tokenCount(tokens.cache.write)} cache write`,
    ].join(", ") + `  (${costText(usage)}, ${usage.requests} request${usage.requests === 1 ? "" : "s"})`
  )
}

// OpenCode records a cost only when it knows the model's price; local models have none, so their zero is no bill.
function costText(usage: ModelUsage) {
  return usage.cost === 0 ? "$0.00, no price known" : money(usage.cost)
}

function fit(text: string, width: number) {
  return text.length <= width ? text : `${text.slice(0, Math.max(1, width - 1))}…`
}
