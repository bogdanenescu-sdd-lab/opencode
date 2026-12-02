import { Effect, Option, Result, Schema } from "effect"
import type { LangfuseApi } from "../../shared/langfuse-api.js"
import { deleteBatch, giveUpMs, keyPrefix, nextStep, Pending, pendingKey } from "./domain.js"

/** Port: the plugin's own storage, which outlives a restart. */
export interface ErasureStore {
  readonly get: (key: string) => Effect.Effect<unknown>
  readonly set: (key: string, value: Pending) => Effect.Effect<void>
  readonly remove: (key: string) => Effect.Effect<void>
  /** Every key under the prefix. */
  readonly keys: (prefix: string) => Effect.Effect<ReadonlyArray<string>>
}

const decodePending = Schema.decodeUnknownOption(Pending)

/** Records that a session's traces are to be deleted. Recording it again keeps the first request. */
export const requestErasure = Effect.fn("Langfuse.requestErasure")(function* (
  store: ErasureStore,
  sessionID: string,
  now: number,
) {
  const key = pendingKey(sessionID)
  if ((yield* store.get(key)) !== undefined) return
  yield* store.set(key, { requested: now })
})

export interface ErasureReport {
  /** Sessions whose traces are all gone. */
  readonly completed: ReadonlyArray<string>
  /** Traces asked to be deleted in this run. Langfuse deletes in the background, so one may be asked for again. */
  readonly deleted: number
  /** Sessions Langfuse could not be asked about this time; they are tried again. */
  readonly failed: ReadonlyArray<{ readonly sessionID: string; readonly reason: string }>
  /** Sessions still not erased a month after the request, no longer tried. */
  readonly abandoned: ReadonlyArray<string>
}

/**
 * Works through every pending erasure: deletes the traces Langfuse still lists for each session, and closes those it
 * has listed none of for the whole quiet period. A failure leaves the erasure pending for the next run.
 */
export const processErasures = Effect.fn("Langfuse.processErasures")(function* (
  store: ErasureStore,
  api: Pick<LangfuseApi, "traceIds" | "deleteTraces">,
  now: number,
) {
  const completed: string[] = []
  const failed: { sessionID: string; reason: string }[] = []
  const abandoned: string[] = []
  let deleted = 0
  for (const key of yield* store.keys(keyPrefix)) {
    const sessionID = key.slice(keyPrefix.length)
    // Not written by this version of the plugin: start over rather than keep it forever.
    const pending = Option.getOrElse(decodePending(yield* store.get(key)), () => ({ requested: now }))
    const outcome = yield* Effect.result(erase(api, sessionID, pending, now))
    if (Result.isFailure(outcome)) {
      if (now - pending.requested >= giveUpMs) {
        abandoned.push(sessionID)
        yield* store.remove(key)
        continue
      }
      failed.push({ sessionID, reason: outcome.failure.message })
      continue
    }
    const step = outcome.success
    if (step.kind === "done") {
      completed.push(sessionID)
      yield* store.remove(key)
      continue
    }
    if (step.kind === "delete") deleted += step.traceIds.length
    yield* store.set(key, step.pending)
  }
  return { completed, deleted, failed, abandoned } satisfies ErasureReport
})

const erase = (api: Pick<LangfuseApi, "traceIds" | "deleteTraces">, sessionID: string, pending: Pending, now: number) =>
  Effect.gen(function* () {
    const step = nextStep(pending, yield* api.traceIds(sessionID), now)
    if (step.kind === "delete")
      for (let start = 0; start < step.traceIds.length; start += deleteBatch)
        yield* api.deleteTraces(step.traceIds.slice(start, start + deleteBatch))
    return step
  })
