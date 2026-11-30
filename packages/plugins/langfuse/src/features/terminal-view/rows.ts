import type { TurnRow } from "../../rpc.js"
import {
  clock,
  compact,
  duration,
  fit,
  money,
  outcomeMark,
  totalTokens,
  type Tone,
} from "../../shared/presentation/format.js"

// The text of one line in the list of turns. `width` is the room the line has; columns drop out as it gets narrower.

export interface Layout {
  readonly counts: boolean
  readonly cost: boolean
  readonly models: boolean
}

export function layoutFor(width: number): Layout {
  return { counts: width >= 52, cost: width >= 62, models: width >= 80 }
}

const pad = (text: string, width: number) => text.padStart(width)

/** The labels above the columns. */
export function headerLine(width: number) {
  const layout = layoutFor(width)
  return [
    "  ",
    "time    ".padEnd(8),
    pad("took", 7),
    ...(layout.counts ? [pad("calls", 5), pad("tools", 5)] : []),
    pad("tokens", 7),
    ...(layout.cost ? [pad("cost", 8)] : []),
    ...(layout.models ? ["models"] : []),
  ].join(" ")
}

/** One turn as a line. The mark is separate so the view can colour it by outcome. */
export function turnLine(
  row: TurnRow,
  input: { readonly now: number; readonly width: number; readonly timeZone?: string },
): { readonly mark: string; readonly tone: Tone; readonly text: string } {
  const layout = layoutFor(input.width)
  const { mark, tone } = outcomeMark(row.outcome)
  // A running turn counts up from its start, a finished one shows how long it took.
  const took = row.outcome === "running" ? Math.max(0, input.now - row.startedAt) : row.durationMs
  const fixed = [
    clock(row.startedAt, input.timeZone).padEnd(8),
    pad(duration(took), 7),
    ...(layout.counts ? [pad(String(row.steps), 5), pad(String(row.toolCalls), 5)] : []),
    pad(compact(totalTokens(row.tokens)), 7),
    ...(layout.cost ? [pad(money(row.cost) ?? "-", 8)] : []),
  ].join(" ")
  const used = 2 + fixed.length + 1
  const models = layout.models
    ? fit(`${row.subagent ? "subagent " : ""}${row.models.join(", ")}`, Math.max(0, input.width - used - 1))
    : ""
  return { mark, tone, text: models === "" ? fixed : `${fixed} ${models}` }
}
