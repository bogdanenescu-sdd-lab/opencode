import type { IntegrationDomain } from "@opencode/plugin/effect/integration"
import { Effect } from "effect"
import { integrationID } from "./domain.js"

/** The active connection's stored value, or undefined when there is none or it cannot be read. */
export function activeCredential(integration: IntegrationDomain) {
  return Effect.gen(function* () {
    const connection = yield* integration.connection.active(integrationID)
    if (!connection) return undefined
    return yield* integration.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined))
  })
}
