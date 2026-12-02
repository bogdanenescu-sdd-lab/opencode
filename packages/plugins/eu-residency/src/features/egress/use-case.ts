import { Effect, Option, Schema } from "effect"
import { dayKey, EgressDay, expired, keyPrefix, record, type EgressRow, type Request } from "./domain.js"

/** The plugin's own key-value storage, as OpenCode gives it to plugins. */
export interface EgressStore {
  readonly get: (key: string) => Effect.Effect<unknown>
  readonly set: (key: string, value: readonly EgressRow[]) => Effect.Effect<void>
  readonly remove: (key: string) => Effect.Effect<void>
  readonly keys: (prefix: string) => Effect.Effect<readonly string[]>
}

const decodeDay = Schema.decodeUnknownOption(EgressDay)

/**
 * Adds a request to its day's record. Requests of one OpenCode server arrive one at a time through `semaphore`, so a
 * read and its write never interleave with another's.
 */
export const noteRequest = Effect.fn("EuResidency.noteRequest")(function* (store: EgressStore, request: Request) {
  const key = dayKey(request.at)
  // A day written by an older or damaged version starts again rather than failing the request.
  const rows = Option.getOrElse(decodeDay(yield* store.get(key)), () => [] as readonly EgressRow[])
  yield* store.set(key, record(rows, request))
})

/** Drops the days older than the retention period. */
export const pruneDays = Effect.fn("EuResidency.pruneDays")(function* (store: EgressStore, now: number) {
  const old = (yield* store.keys(keyPrefix)).filter((key) => expired(key, now))
  yield* Effect.forEach(old, (key) => store.remove(key), { discard: true })
  return old.length
})

/** The rows of the last `days` days, today included. */
export const recentRows = Effect.fn("EuResidency.recentRows")(function* (
  store: EgressStore,
  now: number,
  days: number,
) {
  const keys = Array.from({ length: days }, (_, index) => dayKey(now - index * 86_400_000))
  const rows = yield* Effect.forEach(keys, (key) =>
    store.get(key).pipe(Effect.map((value) => Option.getOrElse(decodeDay(value), () => [] as readonly EgressRow[]))),
  )
  return rows.flat()
})
