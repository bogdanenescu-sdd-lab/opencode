import { Effect } from "effect"
import type { Endpoint } from "../../shared/settings.js"
import { readInventory } from "./domain.js"
import type { DiscoveryPorts } from "./ports.js"

/**
 * Asks one server which models it runs. The model list is required; `/props` is extra detail only some servers have,
 * so a server without it, or one that refuses it, still lists its models.
 */
export const discover = Effect.fn("LocalDiscovery.discover")(function* (endpoint: Endpoint, ports: DiscoveryPorts) {
  const models = yield* ports.getJson(`${endpoint.baseURL}/models`, endpoint.apiKey)
  const props = yield* ports
    .getJson(`${endpoint.baseURL.replace(/\/v1$/, "")}/props`, endpoint.apiKey)
    .pipe(Effect.orElseSucceed(() => undefined))
  return readInventory({ models, props, includeUnloaded: endpoint.includeUnloaded })
})
