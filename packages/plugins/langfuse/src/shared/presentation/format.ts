import type { Status, Totals, TurnRow } from "../../rpc.js"

// Pure text for the terminal view: numbers, durations and status lines. Nothing here draws or reads the terminal.

/** How a line should be coloured: by what it means, not by a colour. */
export type Tone = "ok" | "warning" | "error" | "muted"

const units = [
  { suffix: "k", size: 1_000 },
  { suffix: "M", size: 1_000_000 },
  { suffix: "B", size: 1_000_000_000 },
]

// One decimal below 10, none above: 1.5k, 12k.
const rounded = (value: number) => String(value < 10 ? Math.round(value * 10) / 10 : Math.round(value))

/** 999, 1.5k, 12k, 1.3M. */
export function compact(value: number) {
  if (Math.abs(value) < 1_000) return String(Math.round(value))
  const start = units.findLastIndex((unit) => Math.abs(value) >= unit.size)
  // 999.5k rounds to 1000k, which reads better as 1M.
  const index =
    start < units.length - 1 && Number(rounded(Math.abs(value) / units[start].size)) >= 1_000 ? start + 1 : start
  return `${rounded(value / units[index].size)}${units[index].suffix}`
}

/** The cost of a model call or session, or nothing when it was free, as local models are. */
export function money(usd: number) {
  if (usd <= 0) return undefined
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  return usd < 100 ? `$${usd.toFixed(2)}` : `$${Math.round(usd)}`
}

/** 480 ms, 4.2s, 38s, 1m 5s, 2h 3m. */
export function duration(ms: number) {
  if (ms < 1_000) return `${Math.round(ms)} ms`
  const seconds = ms / 1_000
  if (seconds < 10) return `${seconds.toFixed(1)}s`
  if (seconds < 60) return `${Math.round(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) {
    const rest = Math.round(seconds - minutes * 60)
    return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`
  }
  const hours = Math.floor(minutes / 60)
  const left = minutes - hours * 60
  return left === 0 ? `${hours}h` : `${hours}h ${left}m`
}

/** The time of day, 24 hours. */
export function clock(ms: number, timeZone?: string) {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(ms)
}

/** Cuts text to `width` columns with an ellipsis. */
export function fit(text: string, width: number) {
  if (width <= 0) return ""
  if (text.length <= width) return text
  return width === 1 ? "…" : `${text.slice(0, width - 1)}…`
}

export function plural(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

export function connectionLine(status: Status): { readonly text: string; readonly tone: Tone } {
  if (status.state === "connected") return { text: `connected, Langfuse ${status.version ?? ""}`.trim(), tone: "ok" }
  if (status.state === "connecting") return { text: "connecting…", tone: "muted" }
  if (status.state === "unreachable") return { text: "can't reach Langfuse", tone: "warning" }
  if (status.state === "unauthorized") return { text: "API keys refused", tone: "error" }
  if (status.state === "unexpected") return { text: "unexpected answer from Langfuse", tone: "error" }
  return { text: "off", tone: "muted" }
}

/** What is wrong with delivery, if anything. A healthy queue says nothing. */
export function deliveryProblem(status: Status): { readonly text: string; readonly tone: Tone } | undefined {
  const { queuedSpans, droppedSpans, failedSpans } = status.delivery
  if (failedSpans > 0) return { text: `${compact(failedSpans)} spans refused by Langfuse`, tone: "error" }
  if (droppedSpans > 0) return { text: `${compact(droppedSpans)} spans dropped`, tone: "warning" }
  if (queuedSpans > 0 && status.state !== "connected")
    return { text: `${compact(queuedSpans)} spans waiting`, tone: "warning" }
  return undefined
}

export function deliveryLine(status: Status) {
  const { sentSpans, queuedSpans, droppedSpans, failedSpans, retries } = status.delivery
  return [
    `sent ${compact(sentSpans)}`,
    `queued ${compact(queuedSpans)}`,
    `dropped ${compact(droppedSpans)}`,
    `refused ${compact(failedSpans)}`,
    ...(retries > 0 ? [`retries ${retries}`] : []),
  ].join(" · ")
}

export function outcomeMark(outcome: TurnRow["outcome"]): { readonly mark: string; readonly tone: Tone } {
  if (outcome === "running") return { mark: "▶", tone: "muted" }
  if (outcome === "succeeded") return { mark: "✓", tone: "ok" }
  if (outcome === "failed") return { mark: "✗", tone: "error" }
  return { mark: "⚠", tone: "warning" }
}

type Tokens = Totals["tokens"]

/** `12k in · 1.1k out`, adding reasoning and cached tokens when there were any. */
export function tokensLine(tokens: Tokens) {
  const cached = tokens.cacheRead + tokens.cacheWrite
  return [
    `${compact(tokens.input)} in`,
    `${compact(tokens.output)} out`,
    ...(tokens.reasoning > 0 ? [`${compact(tokens.reasoning)} reasoning`] : []),
    ...(cached > 0 ? [`${compact(cached)} cached`] : []),
  ].join(" · ")
}

export const totalTokens = (tokens: Tokens) =>
  tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite

/** The rows to show when only `size` fit: a window that keeps the selected row in view. */
export function windowRows(selected: number, count: number, size: number) {
  if (size <= 0 || count <= 0) return { start: 0, end: 0 }
  if (count <= size) return { start: 0, end: count }
  const start = Math.min(Math.max(0, selected - Math.floor(size / 2)), count - size)
  return { start, end: start + size }
}

/** Moves the selection by `by` rows, staying inside the list. */
export function moveSelection(current: number, by: number, count: number) {
  return Math.min(Math.max(0, current + by), Math.max(0, count - 1))
}

/** What the figures cover, so a screen never passes history off as live. */
export function coverage(summary: { readonly since: number; readonly source?: "live" | "history" }, timeZone?: string) {
  if (summary.source !== "history")
    return `Counting started ${clock(summary.since, timeZone)}; earlier turns are not included.`
  const day = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(summary.since)
  const from = `${day}, ${clock(summary.since, timeZone)}`
  return `Read back from Langfuse, not live: turns since ${from}.`
}
