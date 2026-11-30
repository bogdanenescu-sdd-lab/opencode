import { Duration, Effect } from "effect"

/**
 * Tells the screens that a session's figures moved. Marking a session is instant and never blocks; a background loop
 * sends one `changed` per marked session every `interval`, so a burst of events costs a single message. Closing the
 * surrounding scope stops the loop.
 */
export const startPublisher = Effect.fn("Langfuse.publisher")(function* (ports: {
  readonly emit: (sessionID: string) => Effect.Effect<void>
  readonly interval: Duration.Input
}) {
  const dirty = new Set<string>()
  yield* Effect.forever(
    Effect.sleep(ports.interval).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          const sessions = [...dirty]
          dirty.clear()
          return Effect.forEach(sessions, ports.emit, { discard: true })
        }),
      ),
    ),
  ).pipe(Effect.forkScoped)
  return {
    mark: (sessionID: string) => {
      dirty.add(sessionID)
    },
    pending: () => dirty.size,
  }
})

export type Publisher = Effect.Success<ReturnType<typeof startPublisher>>
export const defaultInterval: Duration.Input = "250 millis"
