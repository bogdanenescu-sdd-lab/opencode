import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { markCommits } from "./src/features/commit-trailer/plugin.js"
import { overseeHighImpact } from "./src/features/high-impact/plugin.js"
import { readSettings } from "./src/shared/settings.js"

// The controls that act on what OpenCode's agent does: human approval of high-impact actions and marking of
// AI-assisted commits. Each is on when its section of the settings is. The notice and its acknowledgement run in the
// terminal UI (tui.tsx).
export default Plugin.define({
  id: "opencode.ai-oversight",
  effect: Effect.fn("AiOversight.plugin")(function* (ctx) {
    const result = yield* Effect.promise(() => readSettings(process.env, process.platform))
    if (result.status === "invalid")
      return yield* Effect.logError(`AI oversight settings ${result.path} are invalid: ${result.error}`)
    if (result.status === "off") return
    const settings = result.settings
    if (settings.highImpact) yield* overseeHighImpact(ctx, settings.highImpact.rules)
    if (settings.commitTrailer) yield* markCommits(ctx, settings.commitTrailer.key, settings.directory)
  }),
})
