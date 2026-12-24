// Text for the desktop panel: numbers, durations and status lines. The same rules as the terminal view's
// src/shared/presentation/format.ts, in plain CommonJS because the desktop app loads this folder as is
// (test/gui-format.test.ts checks that both give the same text). Times of day are left to the app's
// I18n service, so nothing here needs Intl or Date.

/** @typedef {"ok" | "warning" | "error" | "muted"} Tone */
/** @typedef {{ input: number, output: number, reasoning: number, cacheRead: number, cacheWrite: number }} Tokens */

const units = [
  { suffix: "k", size: 1000 },
  { suffix: "M", size: 1000000 },
  { suffix: "B", size: 1000000000 },
]

/** One decimal below 10, none above: 1.5k, 12k. @param {number} value */
function rounded(value) {
  return String(value < 10 ? Math.round(value * 10) / 10 : Math.round(value))
}

/** 999, 1.5k, 12k, 1.3M. @param {number} value */
function compact(value) {
  if (Math.abs(value) < 1000) return String(Math.round(value))
  let start = 0
  for (let index = 0; index < units.length; index++) if (Math.abs(value) >= units[index].size) start = index
  // 999.5k rounds to 1000k, which reads better as 1M.
  const index =
    start < units.length - 1 && Number(rounded(Math.abs(value) / units[start].size)) >= 1000 ? start + 1 : start
  return `${rounded(value / units[index].size)}${units[index].suffix}`
}

/** The cost, or nothing when it was free, as local models are. @param {number} usd */
function money(usd) {
  if (usd <= 0) return undefined
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  return usd < 100 ? `$${usd.toFixed(2)}` : `$${Math.round(usd)}`
}

/** 480 ms, 4.2s, 38s, 1m 5s, 2h 3m. @param {number} ms */
function duration(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`
  const seconds = ms / 1000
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

/** @param {number} count @param {string} one @param {string} [many] */
function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many === undefined ? `${one}s` : many}`
}

/** @param {LangfuseStatus} status @returns {{ text: string, tone: Tone }} */
function connectionLine(status) {
  if (status.state === "connected")
    return { text: `connected, Langfuse ${status.version === undefined ? "" : status.version}`.trim(), tone: "ok" }
  if (status.state === "connecting") return { text: "connecting…", tone: "muted" }
  if (status.state === "unreachable") return { text: "can't reach Langfuse", tone: "warning" }
  if (status.state === "unauthorized") return { text: "API keys refused", tone: "error" }
  if (status.state === "unexpected") return { text: "unexpected answer from Langfuse", tone: "error" }
  return { text: "off", tone: "muted" }
}

/** What is wrong with delivery, if anything. @param {LangfuseStatus} status */
function deliveryProblem(status) {
  const delivery = status.delivery
  if (delivery.failedSpans > 0)
    return { text: `${compact(delivery.failedSpans)} spans refused by Langfuse`, tone: /** @type {Tone} */ ("error") }
  if (delivery.droppedSpans > 0)
    return { text: `${compact(delivery.droppedSpans)} spans dropped`, tone: /** @type {Tone} */ ("warning") }
  if (delivery.queuedSpans > 0 && status.state !== "connected")
    return { text: `${compact(delivery.queuedSpans)} spans waiting`, tone: /** @type {Tone} */ ("warning") }
  return undefined
}

/** @param {LangfuseStatus} status */
function deliveryLine(status) {
  const delivery = status.delivery
  return [
    `sent ${compact(delivery.sentSpans)}`,
    `queued ${compact(delivery.queuedSpans)}`,
    `dropped ${compact(delivery.droppedSpans)}`,
    `refused ${compact(delivery.failedSpans)}`,
    ...(delivery.retries > 0 ? [`retries ${delivery.retries}`] : []),
  ].join(" · ")
}

/** @param {LangfuseTurnRow["outcome"]} outcome @returns {{ mark: string, tone: Tone }} */
function outcomeMark(outcome) {
  if (outcome === "running") return { mark: "▶", tone: "muted" }
  if (outcome === "succeeded") return { mark: "✓", tone: "ok" }
  if (outcome === "failed") return { mark: "✗", tone: "error" }
  return { mark: "⚠", tone: "warning" }
}

/** `12k in · 1.1k out`, adding reasoning and cached tokens when there were any. @param {Tokens} tokens */
function tokensLine(tokens) {
  const cached = tokens.cacheRead + tokens.cacheWrite
  return [
    `${compact(tokens.input)} in`,
    `${compact(tokens.output)} out`,
    ...(tokens.reasoning > 0 ? [`${compact(tokens.reasoning)} reasoning`] : []),
    ...(cached > 0 ? [`${compact(cached)} cached`] : []),
  ].join(" · ")
}

/** @param {Tokens} tokens */
function totalTokens(tokens) {
  return tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite
}

module.exports = {
  compact,
  money,
  duration,
  plural,
  connectionLine,
  deliveryProblem,
  deliveryLine,
  outcomeMark,
  tokensLine,
  totalTokens,
}
