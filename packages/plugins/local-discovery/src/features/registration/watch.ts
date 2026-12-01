import { Effect, Schedule } from "effect"
import type { Endpoint } from "../../shared/settings.js"
import type { DiscoveredModel } from "../discovery/domain.js"

/**
 * Asks a server for its models now and then every `refreshSeconds`, and reloads the provider list only when the answer
 * changed. A server that stops answering keeps its last models, so a restart or a brief outage does not make them
 * flicker away, and the outage is reported once rather than on every attempt.
 */
export function watchEndpoint(input: {
  readonly endpoint: Endpoint
  readonly refreshSeconds: number
  readonly discover: (endpoint: Endpoint) => Effect.Effect<readonly DiscoveredModel[], Error>
  readonly publish: (models: readonly DiscoveredModel[]) => Effect.Effect<void>
}) {
  const state = { hash: "", failing: false }
  const attempt = input.discover(input.endpoint).pipe(
    Effect.flatMap((models) => {
      const recovered = state.failing
      state.failing = false
      const hash = JSON.stringify(models)
      const log = recovered
        ? Effect.logInfo(`${input.endpoint.name} answers again`, { baseURL: input.endpoint.baseURL })
        : Effect.void
      if (hash === state.hash) return log
      state.hash = hash
      return log.pipe(Effect.andThen(input.publish(models)))
    }),
    Effect.catch((cause) => {
      if (state.failing) return Effect.void
      state.failing = true
      return Effect.logWarning(`could not list the models of ${input.endpoint.name}`, {
        baseURL: input.endpoint.baseURL,
        cause: cause.message,
      })
    }),
  )
  return attempt.pipe(Effect.repeat(Schedule.spaced(`${input.refreshSeconds} seconds`)), Effect.asVoid)
}
