import { Plugin } from "@opencode/plugin/effect"
import type { SessionRequest } from "@opencode/plugin/effect/session"
import { Effect } from "effect"
import { screenToolResults } from "./src/features/injection/screen.js"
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
    const injection = result.settings.injection
    if (pii.mode === "off" && injection.mode === "off") return
    yield* Effect.logInfo(
      `data protection: personal data ${pii.mode} (${pii.detectors.join(", ")}), injected instructions ${injection.mode}`,
    )

    // Every request to a model: turns, compaction summaries, titles and the generate requests features make. The
    // session keeps what was typed and what tools returned; only what the provider receives changes.
    const inspect = (kind: string) => (request: SessionRequest) =>
      Effect.gen(function* () {
        const target = `a ${kind} request to ${request.model.providerID}/${request.model.id}`
        // Instructions are screened first, on the text as the tool returned it; personal data is masked after.
        const screened = screenToolResults(request.messages, injection.mode)
        for (const item of screened.flagged)
          yield* Effect.logWarning(
            `${target}: output of the ${item.tool} tool looks like instructions to an AI (${item.signals.join(", ")}); ${outcome[injection.mode]}`,
          )
        request.messages = [...screened.messages]
        if (pii.mode === "off") return
        const placeholders = new Placeholders()
        const system = maskDeep(request.system, pii.detectors, placeholders)
        const messages = maskDeep(request.messages, pii.detectors, placeholders)
        const found = describeCounts(placeholders.counts)
        if (!found) return
        if (pii.mode === "warn") {
          yield* Effect.logWarning(`${target} contains personal data, sent unchanged: ${found}`)
          return
        }
        request.system = system
        request.messages = messages
        yield* Effect.logInfo(`masked personal data in ${target}: ${found}`)
      })
    yield* ctx.session.hook("context", inspect("model"))
    yield* ctx.session.hook("compaction", inspect("compaction"))
    yield* ctx.session.hook("title", inspect("title"))
    yield* ctx.session.hook("generate", inspect("generate"))
  }),
})

const outcome = { fence: "fenced as data", block: "withheld", warn: "sent unchanged", off: "" } as const
