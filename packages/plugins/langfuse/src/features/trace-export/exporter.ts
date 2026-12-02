import { Duration, Effect } from "effect"
import type { LangfuseError } from "../../shared/langfuse-api.js"
import { spanOfSession } from "../erasure/domain.js"
import { resourceSpans, type OtlpSpan } from "./otlp.js"
import type { TraceSink } from "./ports.js"

export interface ExporterStats {
  readonly queuedSpans: number
  readonly sentSpans: number
  /** Pushed out of a full queue while Langfuse was unreachable. */
  readonly droppedSpans: number
  /** Refused by Langfuse for a reason that retrying can't fix. */
  readonly failedSpans: number
  readonly retries: number
  readonly lastError?: string
  readonly lastSuccessAt?: number
}

export interface Exporter {
  /** Adds the spans of one finished turn. Never blocks and never fails. */
  readonly enqueue: (spans: ReadonlyArray<OtlpSpan>) => Effect.Effect<void>
  readonly stats: () => ExporterStats
  /**
   * Drops the queued turns of deleted sessions, and those that arrive for them later, so nothing of them is sent after
   * the deletion. Returns how many spans were dropped from the queue.
   */
  readonly discard: (sessionID: string) => Effect.Effect<number>
}

// Enough to cover the turns of recently deleted sessions still finishing; older IDs are forgotten first.
const maxForgottenSessions = 1_000

/**
 * Sends queued spans in batches from a background fiber in the surrounding scope. While Langfuse can't be reached the
 * batch stays at the front of the queue and is retried with a growing delay; the queue is bounded, so a long outage
 * drops the oldest turns instead of growing memory. Closing the scope makes one last attempt to send what is left.
 */
export const startExporter = Effect.fn("Langfuse.exporter")(function* (ports: {
  readonly sink: TraceSink
  /** The OpenCode version, sent as the service version. */
  readonly release: string
  /** How often the queue is checked, and the first retry delay. */
  readonly interval: Duration.Input
  readonly backoffMax: Duration.Input
  readonly maxBatchSpans: number
  readonly maxQueuedSpans: number
  readonly shutdownTimeout: Duration.Input
  readonly now: () => number
}) {
  const queue: Array<ReadonlyArray<OtlpSpan>> = []
  const forgotten = new Set<string>()
  const state = {
    queued: 0,
    sent: 0,
    dropped: 0,
    failed: 0,
    retries: 0,
    lastError: undefined as string | undefined,
    lastSuccessAt: undefined as number | undefined,
    failing: false,
    loggedFailure: undefined as string | undefined,
    delayMs: Duration.toMillis(Duration.fromInputUnsafe(ports.interval)),
  }
  const baseMs = state.delayMs
  const maxMs = Duration.toMillis(Duration.fromInputUnsafe(ports.backoffMax))

  const enqueue: Exporter["enqueue"] = (spans) =>
    Effect.sync(() => {
      if (spans.length === 0 || spans.some((span) => spanOfSession(span, forgotten))) return
      queue.push(spans)
      state.queued += spans.length
      while (state.queued > ports.maxQueuedSpans && queue.length > 1) {
        const oldest = queue.shift() ?? []
        state.queued -= oldest.length
        state.dropped += oldest.length
      }
    })

  const takeBatch = () => {
    const batch: Array<ReadonlyArray<OtlpSpan>> = []
    const taken = { count: 0 }
    while (queue.length > 0 && (batch.length === 0 || taken.count + (queue[0]?.length ?? 0) <= ports.maxBatchSpans)) {
      const group = queue.shift() ?? []
      batch.push(group)
      taken.count += group.length
    }
    state.queued -= taken.count
    return batch
  }

  /** Sends one batch. Returns whether the queue should keep draining. */
  const sendOnce = Effect.gen(function* () {
    const batch = takeBatch()
    if (batch.length === 0) return false
    const spans = batch.flat()
    const failure = yield* ports.sink.send(resourceSpans(spans, ports.release)).pipe(
      Effect.as(undefined),
      Effect.catch((error) => Effect.succeed(error)),
    )
    if (failure === undefined) {
      state.sent += spans.length
      state.lastSuccessAt = ports.now()
      state.lastError = undefined
      state.delayMs = baseMs
      if (state.failing) yield* Effect.logInfo("Langfuse accepts traces again")
      state.failing = false
      state.loggedFailure = undefined
      return true
    }
    state.lastError = failure.message
    const retry = retriable(failure)
    if (retry) {
      // A session deleted while this batch was being sent is left out of the retry.
      const kept = batch.filter((group) => !group.some((span) => spanOfSession(span, forgotten)))
      queue.unshift(...kept)
      state.queued += kept.flat().length
      state.retries++
      state.failing = true
      state.delayMs = Math.min(state.delayMs * 2, maxMs)
    } else state.failed += spans.length
    if (state.loggedFailure !== failure.message) {
      state.loggedFailure = failure.message
      yield* Effect.logWarning(
        retry
          ? `Langfuse is not accepting traces: ${failure.message}. They are kept and retried.`
          : `Langfuse refused ${spans.length} spans: ${failure.message}. They are dropped.`,
      )
    }
    return !retry
  })

  const drain = Effect.gen(function* () {
    while (yield* sendOnce);
  })

  // Added before the loop is forked, so on close the loop stops first and the last flush runs alone.
  yield* Effect.addFinalizer(() => drain.pipe(Effect.timeoutOption(ports.shutdownTimeout), Effect.ignore))
  yield* Effect.forever(
    Effect.suspend(() => Effect.sleep(Duration.millis(state.delayMs)).pipe(Effect.andThen(drain))),
  ).pipe(Effect.forkScoped)

  const discard: Exporter["discard"] = (sessionID) =>
    Effect.sync(() => {
      forgotten.add(sessionID)
      if (forgotten.size > maxForgottenSessions) forgotten.delete(forgotten.values().next().value ?? sessionID)
      const kept = queue.filter((group) => !group.some((span) => spanOfSession(span, forgotten)))
      const dropped = queue.flat().length - kept.flat().length
      queue.splice(0, queue.length, ...kept)
      state.queued -= dropped
      return dropped
    })

  return {
    enqueue,
    discard,
    stats: () => ({
      queuedSpans: state.queued,
      sentSpans: state.sent,
      droppedSpans: state.dropped,
      failedSpans: state.failed,
      retries: state.retries,
      ...(state.lastError === undefined ? {} : { lastError: state.lastError }),
      ...(state.lastSuccessAt === undefined ? {} : { lastSuccessAt: state.lastSuccessAt }),
    }),
  } satisfies Exporter
})

/** An outage, a server error or a rate limit may pass; any other refusal will be refused again. */
function retriable(error: LangfuseError) {
  if (error.kind === "unreachable") return true
  return error.kind === "rejected" && (error.status === 429 || (error.status ?? 0) >= 500)
}
