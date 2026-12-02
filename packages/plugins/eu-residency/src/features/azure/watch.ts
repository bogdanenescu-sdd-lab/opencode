import { Effect, Schedule } from "effect"
import type { AzureLookup } from "./domain.js"
import type { AzurePorts } from "./ports.js"
import { lookupResource } from "./use-case.js"

/** Deployments change rarely, and each check spends a token and three requests. */
export const azureRefresh = "10 minutes"

/**
 * Checks one Azure resource now and every `azureRefresh`, keeping the latest answer in `lookups` and reloading the
 * model list when it changed. A failed check replaces an earlier answer: a deployment that can no longer be verified
 * must not stay offered on the strength of an old one.
 */
export function watchAzure(input: {
  readonly resource: string
  readonly ports: AzurePorts
  readonly lookups: Map<string, AzureLookup>
  readonly changed: Effect.Effect<void>
}) {
  const attempt = lookupResource(input.resource, input.ports).pipe(
    Effect.map((inventory): AzureLookup => ({ status: "found", inventory })),
    Effect.catch((cause) => Effect.succeed<AzureLookup>({ status: "failed", error: cause.message })),
    Effect.flatMap((next) => {
      const previous = input.lookups.get(input.resource)
      if (JSON.stringify(previous) === JSON.stringify(next)) return Effect.void
      input.lookups.set(input.resource, next)
      const log =
        next.status !== "found"
          ? Effect.logWarning(`could not check the deployments of Azure resource ${input.resource}`, {
              error: next.status === "failed" ? next.error : "pending",
            })
          : Effect.logInfo(`checked the deployments of Azure resource ${input.resource}`, {
              location: next.inventory.location,
              deployments: next.inventory.deployments.length,
            })
      return log.pipe(Effect.andThen(input.changed))
    }),
  )
  return attempt.pipe(Effect.repeat(Schedule.spaced(azureRefresh)), Effect.asVoid)
}
