import { Plugin } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import { activeCredential } from "./src/features/connection/adapters.js"
import { connectedEndpoint, endpointForm, integrationID, integrationName } from "./src/features/connection/domain.js"
import { followConnection } from "./src/features/connection/follow.js"
import { httpDiscovery } from "./src/features/discovery/adapters.js"
import type { DiscoveredModel } from "./src/features/discovery/domain.js"
import { discover } from "./src/features/discovery/use-case.js"
import { applyInventory } from "./src/features/registration/apply.js"
import { watchEndpoint } from "./src/features/registration/watch.js"
import { type Endpoint, readSettings } from "./src/shared/settings.js"

export default Plugin.define({
  id: "opencode.local-discovery",
  effect: Effect.fn("LocalDiscovery.plugin")(function* (ctx) {
    const settings = readSettings(ctx.options, process.env)
    if (!settings.ok) {
      yield* Effect.logWarning(`Local discovery plugin is off. ${settings.errors.join("; ")}`)
      return
    }
    // The Unsloth Studio endpoint follows the active `/connect` connection; the others are fixed by options and env.
    const configured = settings.settings.endpoints.find((endpoint) => endpoint.providerID === integrationID)
    const fixed = settings.settings.endpoints.filter((endpoint) => endpoint.providerID !== integrationID)
    const connected: { endpoint?: Endpoint } = {}

    yield* ctx.integration.transform((integrations) => {
      integrations.update(integrationID, (integration) => {
        integration.name = integrationName
      })
      integrations.method.update({ integrationID, method: { type: "key", label: "API key", form: endpointForm } })
    })

    const inventories = new Map<string, readonly DiscoveredModel[]>()
    yield* ctx.provider.transform((providers) => {
      for (const endpoint of connected.endpoint ? [...fixed, connected.endpoint] : fixed)
        applyInventory(
          providers,
          endpoint,
          inventories.get(endpoint.providerID) ?? [],
          settings.settings.compactionBuffer,
        )
    })

    const ports = httpDiscovery({ timeoutMs: 15_000 })
    const watch = (endpoint: Endpoint) =>
      watchEndpoint({
        endpoint,
        refreshSeconds: settings.settings.refreshSeconds,
        discover: (target) => discover(target, ports),
        publish: (models) =>
          Effect.suspend(() => {
            inventories.set(endpoint.providerID, models)
            return ctx.provider.reload()
          }),
      })
    // Startup must not wait for the network, so each server is watched in the plugin's scope. Closing it stops them.
    for (const endpoint of fixed) yield* watch(endpoint).pipe(Effect.forkScoped({ startImmediately: true }))

    yield* followConnection({
      read: activeCredential(ctx.integration).pipe(
        Effect.map((credential) => connectedEndpoint(credential, configured)),
      ),
      changes: ctx.event
        .subscribe({ types: ["credential.switched", "credential.updated"] })
        .pipe(Stream.filter((event) => event.data.integrationID === integrationID)),
      apply: (endpoint) =>
        Effect.suspend(() => {
          // Another installation's models are not this one's: nothing is listed until it answers.
          connected.endpoint = endpoint
          inventories.delete(integrationID)
          return ctx.provider.reload()
        }),
      watch,
    })
  }),
})
