import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { describe, evaluate, type Hidden } from "./src/features/guard/domain.js"
import { readPolicy } from "./src/shared/policy.js"

export default Plugin.define({
  id: "opencode.eu-residency",
  effect: Effect.fn("EuResidency.plugin")(function* (ctx) {
    const result = yield* Effect.promise(() => readPolicy(process.env, process.platform))
    if (result.status === "off") return
    if (result.status === "invalid")
      yield* Effect.logError(`EU residency policy ${result.path} is invalid, so every model is hidden: ${result.error}`)
    else yield* Effect.logInfo(`EU residency policy ${result.path} is in force`)

    const runSync = Effect.runSyncWith(yield* Effect.context())
    const reported = { hidden: "" }
    // Models are built from the finished provider list, after every plugin's provider transform, so this sees each
    // provider however late its plugin loaded. A provider without models cannot be picked.
    yield* ctx.model.transform((models) => {
      // Only providers with models to offer; the catalogue's unconfigured templates have none.
      const providerIDs = models.provider
        .list()
        .map((record) => record.provider.id)
        .filter((providerID) => models.list(providerID).length > 0)
      const hidden: readonly Hidden[] =
        result.status === "on"
          ? evaluate(result.policy, providerIDs).hidden
          : providerIDs.map((providerID) => ({ providerID, reason: "the EU residency policy is invalid" }))
      for (const item of hidden)
        for (const model of models.list(item.providerID)) models.remove(item.providerID, model.id)
      const summary = describe(hidden)
      if (summary === reported.hidden) return
      reported.hidden = summary
      if (summary) runSync(Effect.logWarning(`EU residency policy hides ${summary}`))
    })
  }),
})
