import { createHash } from "crypto"

/** A sealed record line: an entry or `chain.start`, with its `time`, `event` and `hash`. */
export type RecordLine = Readonly<Record<string, unknown>> & {
  readonly time: string
  readonly event: string
  readonly hash: string
}

/** The hash a chain's first line follows. */
export const genesis = "0".repeat(64)

/**
 * A line's hash: SHA-256 of the previous line's hash and the line's own JSON without its `hash`. Changing, removing or
 * reordering a line changes every hash after it, so the chain shows where a file was altered.
 */
export function hashLine(previous: string, line: Readonly<Record<string, unknown>>) {
  return createHash("sha256").update(previous).update(JSON.stringify(line)).digest("hex")
}

/** The line to write, with its hash. */
export function seal<Line extends Readonly<Record<string, unknown>>>(line: Line, previous: string) {
  return { ...line, hash: hashLine(previous, line) }
}

/** A day's file for one OpenCode process: `2026-12-02-k3x9q2.jsonl`. Each process keeps its own chain. */
export function chainFileName(at: number, run: string) {
  return `${new Date(at).toISOString().slice(0, 10)}-${run}.jsonl`
}

const chainFile = /^(\d{4}-\d{2}-\d{2})-[a-z0-9]+\.jsonl$/

/** The UTC day a chain file holds, or undefined for any other file. */
export function chainFileDay(name: string) {
  return chainFile.exec(name)?.[1]
}

/** The record of files removed when their retention ended, chained like the rest. */
export const retentionFileName = "retention.jsonl"

/** Whether a day is past the retention period at `now`. */
export function expired(day: string, now: number, retentionDays: number) {
  return now - Date.parse(`${day}T00:00:00Z`) > (retentionDays + 1) * 86_400_000
}
