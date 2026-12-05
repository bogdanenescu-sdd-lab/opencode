import { Effect, FiberHandle, Stream } from "effect"
import type { Endpoint } from "../../shared/settings.js"

/**
 * Keeps the connected endpoint current: reads it now and on every change to the connections, and when it differs
 * (another installation, address or key) applies it and watches it instead of the previous one. Runs in the background,
 * so startup does not wait for the credential store.
 */
export function followConnection(input: {
  readonly read: Effect.Effect<Endpoint | undefined>
  readonly changes: Stream.Stream<unknown, unknown>
  readonly apply: (endpoint: Endpoint | undefined) => Effect.Effect<void>
  readonly watch: (endpoint: Endpoint) => Effect.Effect<void>
}) {
  return Effect.gen(function* () {
    const watcher = yield* FiberHandle.make<void, never>()
    const current = { key: "" }
    const sync = Effect.gen(function* () {
      const endpoint = yield* input.read
      const key = JSON.stringify(endpoint ?? null)
      if (key === current.key) return
      current.key = key
      // The old server's watch stops first, so a late answer from it cannot be listed under the new one.
      yield* FiberHandle.clear(watcher)
      yield* input.apply(endpoint)
      if (endpoint) yield* FiberHandle.run(watcher, input.watch(endpoint))
    })
    yield* sync.pipe(
      Effect.andThen(input.changes.pipe(Stream.runForEach(() => sync))),
      // Without change events the endpoint stays as it is until the next start; that is worth knowing.
      Effect.catch((cause) => Effect.logWarning("stopped following the Unsloth Studio connection", { cause })),
      Effect.forkScoped({ startImmediately: true }),
    )
  })
}
