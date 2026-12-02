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

/** The copies of the plugin in this process, oldest first, and their exporters. Shared through the global object. */
export interface Senders {
  readonly copies: symbol[]
  readonly exporters: Map<symbol, Pick<Exporter, "enqueue" | "stats">>
}

/**
 * OpenCode runs one copy of the plugin per open project, and every copy sees every session, so each would send every
 * turn. Only the oldest copy still running sends: it has followed the sessions longest, so it has seen every turn
 * whole. The others build the same turns, with the same IDs, for the screens that ask them, and drop them. When the
 * oldest stops, the next oldest takes over.
 */
export function joinSenders(senders: Senders, self: symbol, exporter: Pick<Exporter, "enqueue" | "stats">) {
  senders.copies.push(self)
  senders.exporters.set(self, exporter)
  const sender = () => senders.exporters.get(senders.copies[0] ?? self) ?? exporter
  return {
    /** Queues a finished turn when this copy is the sender, and drops it otherwise. */
    enqueue: (spans: Parameters<Exporter["enqueue"]>[0]) =>
      Effect.suspend(() => (senders.copies[0] === self ? exporter.enqueue(spans) : Effect.void)),
    /** The delivery figures of the copy that sends, whichever copy a screen asks. */
    stats: () => sender().stats(),
    leave: () => {
      const index = senders.copies.indexOf(self)
      if (index >= 0) senders.copies.splice(index, 1)
      senders.exporters.delete(self)
    },
  }
}
