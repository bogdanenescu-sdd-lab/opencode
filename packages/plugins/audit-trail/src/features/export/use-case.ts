import { Effect, Schedule } from "effect"
import type { RecordLine } from "../record/chain.js"
import { logsRequest } from "./domain.js"

/** Sends one OTLP logs request; fails on anything but a 2xx answer. */
export type Send = (body: unknown) => Effect.Effect<void, Error>

/** Lines waiting are capped, so a long outage cannot grow memory without end; the local record keeps them all. */
export const queueLimit = 10_000
const batchSize = 500

/**
 * A copy of the record for a collector. Lines are queued as they are written and sent in batches; a failed batch
 * stays queued and is tried again after a growing wait, up to five minutes. The local files remain the complete
 * record: lines still queued when OpenCode stops, or dropped past the cap, are only there.
 */
export function makeExporter(input: {
  readonly send: Send
  readonly resource: { readonly run: string; readonly version: string }
  readonly intervalSeconds: number
}) {
  const queue: RecordLine[] = []
  const state = { dropped: 0, failing: false }

  const offer = (lines: readonly RecordLine[]) =>
    Effect.gen(function* () {
      queue.push(...lines)
      const over = queue.length - queueLimit
      if (over <= 0) return
      queue.splice(0, over)
      state.dropped += over
      yield* Effect.logError(`the audit export queue is full; ${over} older lines were not exported`, {
        droppedSoFar: state.dropped,
      })
    })

  /** Sends what is queued, a batch at a time, and stops at the first failure. */
  const flush = Effect.gen(function* () {
    while (queue.length > 0) {
      const batch = queue.slice(0, batchSize)
      yield* input.send(logsRequest(batch, input.resource))
      queue.splice(0, batch.length)
    }
  })

  const report = flush.pipe(
    Effect.tap(() =>
      Effect.suspend(() => {
        if (!state.failing) return Effect.void
        state.failing = false
        return Effect.logInfo("the audit export reaches its collector again")
      }),
    ),
    Effect.tapError((cause) =>
      Effect.suspend(() => {
        if (state.failing) return Effect.void
        state.failing = true
        return Effect.logWarning("could not export the audit trail; retrying", { error: cause.message })
      }),
    ),
  )

  const run = report.pipe(
    // Waits double after each failure, from the interval up to five minutes.
    Effect.retry(
      Schedule.min([Schedule.exponential(`${input.intervalSeconds} seconds`), Schedule.spaced("5 minutes")]),
    ),
    Effect.repeat(Schedule.spaced(`${input.intervalSeconds} seconds`)),
    Effect.asVoid,
  )

  return { offer, flush: report.pipe(Effect.ignore), run, queued: () => queue.length }
}
