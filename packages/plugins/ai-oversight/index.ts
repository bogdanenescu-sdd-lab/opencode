import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { markCommits } from "./src/features/commit-trailer/plugin.js"
import { overseeHighImpact } from "./src/features/high-impact/plugin.js"
import { readSystemConfig } from "./src/features/compliance/adapters.js"
import { aiOversightStatus } from "./src/features/compliance/status.js"
import { complianceDefinition, fingerprint } from "./src/shared/compliance.js"
import { readSettings } from "./src/shared/settings.js"

// The controls that act on what OpenCode's agent does: human approval of high-impact actions and marking of
// AI-assisted commits. Each is on when its section of the settings is. The notice and its acknowledgement run in the
// terminal UI (tui.tsx).
export default Plugin.define({
  id: "opencode.ai-oversight",
  effect: Effect.fn("AiOversight.plugin")(function* (ctx) {
    const result = yield* Effect.promise(() => readSettings(process.env, process.platform))
    const sha256 = result.status === "off" ? undefined : yield* Effect.promise(() => fingerprint(result.path))
    const system = yield* Effect.promise(() => readSystemConfig(process.env, process.platform))
    // Registered first, so `/compliance` can tell a plugin that is off from one that is not installed.
    yield* ctx.rpc
      .register(complianceDefinition("opencode.ai-oversight.compliance"), {
        status: () => Effect.sync(() => aiOversightStatus(result, sha256, system, process.platform)),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("could not offer the compliance status", { cause })))
    if (result.status === "invalid")
      return yield* Effect.logError(`AI oversight settings ${result.path} are invalid: ${result.error}`)
    if (result.status === "off") return
    const settings = result.settings
    if (settings.highImpact) yield* overseeHighImpact(ctx, settings.highImpact.rules)
    if (settings.commitTrailer) yield* markCommits(ctx, settings.commitTrailer.key, settings.directory)
  }),
})
