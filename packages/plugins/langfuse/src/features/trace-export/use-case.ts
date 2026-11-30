import { Duration, Effect, Stream } from "effect"
import type { Exporter } from "./exporter.js"
import { createTracker, type Ids, type TraceEvent } from "./domain.js"
import { turnSpans, type MappingContext } from "./otlp.js"

/**
 * Follows OpenCode's events, builds a trace for each finished turn and queues it for export. If the event stream
 * fails or ends, it subscribes again after `retryDelay`, because observability must keep working for as long as the
 * plugin does. Nothing here can fail a session: it only reads events.
 */
export const exportTraces = Effect.fn("Langfuse.exportTraces")(function* (ports: {
  readonly subscribe: () => Stream.Stream<TraceEvent, unknown>
  readonly exporter: Pick<Exporter, "enqueue">
  readonly context: MappingContext
  readonly ids: Ids
  readonly retryDelay: Duration.Input
}) {
  const tracker = createTracker(ports.ids)
  // Each attempt subscribes anew, so a retry never replays a stream that already ended.
  const consume = Effect.suspend(() =>
    ports.subscribe().pipe(
      Stream.runForEach((event) => {
        const finished = tracker.apply(event)
        return finished === undefined ? Effect.void : ports.exporter.enqueue(turnSpans(finished, ports.context))
      }),
    ),
  ).pipe(
    Effect.catch((error) => Effect.logWarning("Langfuse stopped following OpenCode's events; trying again", error)),
  )
  return yield* consume.pipe(Effect.andThen(Effect.sleep(ports.retryDelay)), Effect.forever)
})
