import { Duration, Effect, Stream } from "effect"
import type { Exporter } from "./exporter.js"
import type { FinishedTurn, Tracker, TraceEvent } from "../../shared/turns.js"
import { turnSpans, type MappingContext } from "./otlp.js"

/**
 * Follows OpenCode's events, builds a trace for each finished turn and queues it for export. If the event stream
 * fails or ends, it subscribes again after `retryDelay`, because observability must keep working for as long as the
 * plugin does. Nothing here can fail a session: it only reads events.
 */
export const exportTraces = Effect.fn("Langfuse.exportTraces")(function* (ports: {
  readonly subscribe: () => Stream.Stream<TraceEvent, unknown>
  readonly tracker: Tracker
  readonly exporter: Pick<Exporter, "enqueue">
  readonly context: MappingContext
  readonly retryDelay: Duration.Input
  /** Told about every event once the tracker has applied it, and about the turn it finished, if any. */
  readonly observe: (event: TraceEvent, finished: FinishedTurn | undefined) => void
}) {
  const tracker = ports.tracker
  // Each attempt subscribes anew, so a retry never replays a stream that already ended.
  const consume = Effect.suspend(() =>
    ports.subscribe().pipe(
      Stream.runForEach((event) => {
        const finished = tracker.apply(event)
        ports.observe(event, finished)
        return finished === undefined ? Effect.void : ports.exporter.enqueue(turnSpans(finished, ports.context))
      }),
    ),
  ).pipe(
    Effect.catch((error) => Effect.logWarning("Langfuse stopped following OpenCode's events; trying again", error)),
  )
  return yield* consume.pipe(Effect.andThen(Effect.sleep(ports.retryDelay)), Effect.forever)
})

/**
 * Ends every turn still running and queues it as interrupted, for when the plugin stops. A turn cut off by a restart
 * is marked incomplete in Langfuse instead of being lost. Run it before the exporter's last flush.
 */
export const closeOpenTurns = Effect.fn("Langfuse.closeOpenTurns")(function* (ports: {
  readonly tracker: Tracker
  readonly exporter: Pick<Exporter, "enqueue">
  readonly context: MappingContext
  readonly now: () => number
}) {
  const turns = ports.tracker.closeAll(ports.now(), "shutdown")
  yield* Effect.forEach(turns, (turn) => ports.exporter.enqueue(turnSpans(turn, ports.context)), { discard: true })
})
