import { Duration, Effect } from "effect"
import type { LangfuseApi } from "../../shared/langfuse-api.js"
import type { ConnectionStatus, StatusStore } from "../../shared/status.js"
import { describe, shouldRetry, statusFromError } from "./domain.js"

/** Asks Langfuse for its version and for the project the keys belong to. Never fails: the result says what happened. */
export const checkConnection = Effect.fn("Langfuse.checkConnection")(function* (
  api: Pick<LangfuseApi, "health" | "project">,
) {
  return yield* api.health.pipe(
    Effect.flatMap((health) =>
      api.project.pipe(
        Effect.map(
          (project): ConnectionStatus => ({
            state: "connected",
            version: health.version,
            projectId: project.id,
            projectName: project.name,
          }),
        ),
      ),
    ),
    Effect.catch((error) => Effect.succeed(statusFromError(error))),
  )
})

/**
 * Checks the connection, publishes the result and logs it. While Langfuse doesn't answer it checks again after
 * `interval`; any other result ends the loop. A change of status is logged once, not on every retry.
 */
export const monitorConnection = Effect.fn("Langfuse.monitorConnection")(function* (ports: {
  readonly api: Pick<LangfuseApi, "health" | "project">
  readonly status: StatusStore
  readonly interval: Duration.Input
}) {
  ports.status.set({ state: "connecting" })
  const loop = (previous: ConnectionStatus["state"] | undefined): Effect.Effect<void> =>
    Effect.gen(function* () {
      const status = yield* checkConnection(ports.api)
      ports.status.set(status)
      if (status.state !== previous)
        yield* status.state === "connected" ? Effect.logInfo(describe(status)) : Effect.logWarning(describe(status))
      if (!shouldRetry(status)) return
      yield* Effect.sleep(ports.interval)
      return yield* loop(status.state)
    })
  return yield* loop(undefined)
})
