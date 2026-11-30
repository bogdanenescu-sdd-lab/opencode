export const limits = {
  defaultTimeoutSeconds: 1800,
  maxTimeoutSeconds: 3600,
  defaultMaxEvents: 10,
  maxEvents: 50,
  linesPerEvent: 20,
  // A line without a newline (a progress bar, a binary blob) must not grow without bound.
  maxCarry: 10_000,
}

export interface Rules {
  readonly pattern: RegExp
  readonly until?: RegExp
  readonly maxEvents: number
  readonly timeoutSeconds: number
}

export type StopReason = "until" | "max-events" | "exited" | "timeout" | "unreadable"

export function compileRules(input: {
  readonly pattern: string
  readonly until?: string
  readonly maxEvents?: number
  readonly timeoutSeconds?: number
}): { readonly ok: true; readonly rules: Rules } | { readonly ok: false; readonly message: string } {
  const pattern = regex(input.pattern)
  if (pattern === undefined) return { ok: false, message: `Invalid pattern: ${input.pattern}` }
  const until = input.until === undefined ? undefined : regex(input.until)
  if (input.until !== undefined && until === undefined) return { ok: false, message: `Invalid until: ${input.until}` }
  return {
    ok: true,
    rules: {
      pattern,
      ...(until === undefined ? {} : { until }),
      maxEvents: clamp(input.maxEvents ?? limits.defaultMaxEvents, 1, limits.maxEvents),
      timeoutSeconds: clamp(input.timeoutSeconds ?? limits.defaultTimeoutSeconds, 1, limits.maxTimeoutSeconds),
    },
  }
}

export interface Progress {
  /** The unfinished last line, completed by the next read. */
  readonly carry: string
  readonly events: number
}

export const initial: Progress = { carry: "", events: 0 }

/**
 * Splits newly read output into lines and picks the ones to report. Lines after a stop-pattern match are dropped.
 * `final` is set on the read after the command exited, so the unfinished last line counts too.
 */
export function scan(progress: Progress, text: string, rules: Rules, final: boolean) {
  const parts = (progress.carry + text).split(/\r\n|\r|\n/)
  const carry = final ? "" : (parts.pop() ?? "").slice(-limits.maxCarry)
  const lines = parts.filter((line) => line !== "")
  const untilIndex = rules.until === undefined ? -1 : lines.findIndex((line) => rules.until?.test(line))
  const considered = untilIndex === -1 ? lines : lines.slice(0, untilIndex + 1)
  const matched = considered.filter((line, index) => index === untilIndex || rules.pattern.test(line))
  const events = progress.events + (matched.length > 0 ? 1 : 0)
  const stop: StopReason | undefined =
    untilIndex !== -1 ? "until" : events >= rules.maxEvents ? "max-events" : undefined
  return { progress: { carry, events }, matched, stop }
}

export function formatEvent(input: {
  readonly monitorID: string
  readonly shellID: string
  readonly pattern: string
  readonly lines: ReadonlyArray<string>
  readonly stop?: StopReason
  readonly maxEvents: number
}) {
  const shown = input.lines.slice(0, limits.linesPerEvent)
  const hidden = input.lines.length - shown.length
  return [
    `<monitor id="${input.monitorID}" shell="${input.shellID}">`,
    ...(input.lines.length > 0 ? [`${input.lines.length} new line(s) matching /${input.pattern}/:`, ...shown] : []),
    ...(hidden > 0 ? [`(${hidden} more matching lines not shown)`] : []),
    ...(input.stop === undefined ? [] : [stopNote(input.stop, input.maxEvents)]),
    "</monitor>",
  ].join("\n")
}

function stopNote(reason: StopReason, maxEvents: number) {
  if (reason === "until") return "The monitor stopped: its until pattern matched."
  if (reason === "max-events")
    return `The monitor stopped after ${maxEvents} events. Start a new monitor if you still need to watch.`
  if (reason === "exited") return "The monitor stopped: the command exited."
  if (reason === "timeout") return "The monitor stopped: it reached its timeout."
  return "The monitor stopped: the output file could not be read."
}

function regex(source: string) {
  try {
    return new RegExp(source)
  } catch {
    return undefined
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.floor(value)))
}
