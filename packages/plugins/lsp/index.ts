import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { registerDiagnosticsOnEdit } from "./src/features/diagnostics-on-edit/hook.js"
import { registerDiagnosticsTool } from "./src/features/diagnostics-tool/tool.js"
import { serverRegistry } from "./src/shared/server-registry.js"
import { readSettings } from "./src/shared/settings.js"

export default Plugin.define({
  id: "opencode.lsp",
  effect: Effect.fn("Lsp.plugin")(function* (ctx) {
    const parsed = readSettings(ctx.options)
    if (parsed.warning !== undefined) yield* Effect.logWarning(`lsp: ${parsed.warning}`)
    const root = ctx.location.directory
    // Servers start on first use and stop when the plugin's scope closes.
    const servers = yield* serverRegistry({ settings: parsed.settings, root, scope: yield* Effect.scope })
    yield* registerDiagnosticsOnEdit(ctx.tool, { servers, root, maxErrors: parsed.settings.maxErrors })
    yield* registerDiagnosticsTool(ctx.tool, { servers, root })
  }),
})
