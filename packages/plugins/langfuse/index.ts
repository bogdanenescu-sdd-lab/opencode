import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { monitorConnection } from "./src/features/connection/use-case.js"
import { httpLangfuseApi } from "./src/shared/langfuse-api.js"
import { readCredentials, readSettings } from "./src/shared/settings.js"
import { statusStore } from "./src/shared/status.js"

export default Plugin.define({
  id: "opencode.langfuse",
  effect: Effect.fn("Langfuse.plugin")(function* (ctx) {
    const settings = readSettings(ctx.options, process.env)
    if (!settings.ok) {
      yield* Effect.logWarning(`Langfuse plugin is off. ${settings.errors.join("; ")}`)
      return
    }
    const credentials = readCredentials(process.env)
    if (credentials === undefined) {
      yield* Effect.logInfo(
        "Langfuse plugin is installed but off: set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.",
      )
      return
    }
    const status = statusStore({ state: "connecting" })
    const api = httpLangfuseApi({ settings: settings.settings, credentials })
    // Startup must not wait for the network, so the check runs in the plugin's scope. Closing the scope stops it.
    yield* monitorConnection({ api, status, interval: "30 seconds" }).pipe(Effect.forkScoped)
  }),
})
