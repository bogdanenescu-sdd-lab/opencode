import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { httpDiscovery } from "./src/features/discovery/adapters.js"
import type { DiscoveredModel } from "./src/features/discovery/domain.js"
import { discover } from "./src/features/discovery/use-case.js"
import { applyInventory } from "./src/features/registration/apply.js"
import { watchEndpoint } from "./src/features/registration/watch.js"
import { readSettings } from "./src/shared/settings.js"

export default Plugin.define({
  id: "opencode.local-discovery",
  effect: Effect.fn("LocalDiscovery.plugin")(function* (ctx) {
    const settings = readSettings(ctx.options, process.env)
    if (!settings.ok) {
      yield* Effect.logWarning(`Local discovery plugin is off. ${settings.errors.join("; ")}`)
      return
    }
    if (settings.settings.endpoints.length === 0) return

    const inventories = new Map<string, readonly DiscoveredModel[]>()
    yield* ctx.provider.transform((providers) => {
      for (const endpoint of settings.settings.endpoints)
        applyInventory(
          providers,
          endpoint,
          inventories.get(endpoint.providerID) ?? [],
          settings.settings.compactionBuffer,
        )
    })

    const ports = httpDiscovery({ timeoutMs: 15_000 })
    // Startup must not wait for the network, so each server is watched in the plugin's scope. Closing it stops them.
    for (const endpoint of settings.settings.endpoints)
      yield* watchEndpoint({
        endpoint,
        refreshSeconds: settings.settings.refreshSeconds,
        discover: (target) => discover(target, ports),
        publish: (models) =>
          Effect.suspend(() => {
            inventories.set(endpoint.providerID, models)
            return ctx.provider.reload()
          }),
      }).pipe(Effect.forkScoped({ startImmediately: true }))
  }),
})
