import type { Plugin } from "@opencode/plugin/effect"
import { Effect, Schema } from "effect"
import type { MonitorRegistry } from "../../shared/registry.js"
import { stopMonitor } from "./use-case.js"

const Input = Schema.Struct({
  monitorID: Schema.String.annotate({ description: "monitorID returned by the monitor tool" }),
})

export function registerStopMonitor(tool: Plugin.Context["tool"], registry: MonitorRegistry) {
  return tool.transform((editor) =>
    editor.add({
      name: "monitor_stop",
      description: "Stop a monitor you started with the monitor tool, once you no longer need its reports.",
      input: Input,
      options: { codemode: false },
      execute: (input, context) =>
        stopMonitor(registry, { sessionID: context.sessionID, monitorID: input.monitorID }).pipe(
          Effect.map((content) => ({ content })),
        ),
    }),
  )
}
