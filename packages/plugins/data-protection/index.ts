import { Plugin } from "@opencode/plugin/effect"
import type { SessionRequest } from "@opencode/plugin/effect/session"
import { Effect } from "effect"
import { describeCounts, maskDeep, Placeholders } from "./src/features/pii/mask.js"
import { readSettings } from "./src/shared/settings.js"

export default Plugin.define({
  id: "opencode.data-protection",
  effect: Effect.fn("DataProtection.plugin")(function* (ctx) {
    const result = yield* Effect.promise(() => readSettings(process.env, process.platform))
    if (result.status === "off") return
    if (result.warning)
      yield* Effect.logError(
        `data protection settings ${result.path} are invalid, so the defaults apply: ${result.warning}`,
      )
    const pii = result.settings.pii
    if (pii.mode === "off") return
    yield* Effect.logInfo(`data protection ${pii.mode === "mask" ? "masks" : "reports"} ${pii.detectors.join(", ")}`)

    // Every request to a model: turns, compaction summaries, titles and the generate requests features make. The
    // session keeps what was typed; only what the provider receives is masked.
    const inspect = (kind: string) => (request: SessionRequest) =>
      Effect.suspend(() => {
        const placeholders = new Placeholders()
        const system = maskDeep(request.system, pii.detectors, placeholders)
        const messages = maskDeep(request.messages, pii.detectors, placeholders)
        const found = describeCounts(placeholders.counts)
        if (!found) return Effect.void
        if (pii.mode === "warn")
          return Effect.logWarning(
            `a ${kind} request to ${request.model.providerID}/${request.model.id} contains personal data, sent unchanged: ${found}`,
          )
        request.system = system
        request.messages = messages
        return Effect.logInfo(
          `masked personal data in a ${kind} request to ${request.model.providerID}/${request.model.id}: ${found}`,
        )
      })
    yield* ctx.session.hook("context", inspect("model"))
    yield* ctx.session.hook("compaction", inspect("compaction"))
    yield* ctx.session.hook("title", inspect("title"))
    yield* ctx.session.hook("generate", inspect("generate"))
  }),
})
