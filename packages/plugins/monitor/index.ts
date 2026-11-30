import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { fileOutputSource, sessionNotifier, shellExits } from "./src/features/start-monitor/adapters.js"
import { registerStartMonitor } from "./src/features/start-monitor/tool.js"
import { registerStopMonitor } from "./src/features/stop-monitor/tool.js"
import { monitorRegistry } from "./src/shared/registry.js"

export default Plugin.define({
  id: "opencode.monitor",
  effect: Effect.fn("Monitor.plugin")(function* (ctx) {
    const registry = monitorRegistry()
    yield* registerStartMonitor(ctx.tool, {
      source: fileOutputSource,
      notifier: sessionNotifier(ctx.session),
      exits: shellExits(ctx.event),
      registry,
      // Closing the plugin's scope interrupts every running monitor.
      scope: yield* Effect.scope,
      newID: () => `mon_${crypto.randomUUID().slice(0, 8)}`,
      interval: "2 seconds",
    })
    yield* registerStopMonitor(ctx.tool, registry)
  }),
})
