import { Tool, type Plugin } from "@opencode/plugin/effect"
import { Effect, Schema } from "effect"
import { limits } from "./domain.js"
import { startMonitor, type MonitorPorts } from "./use-case.js"

const description = `Watch the output of a command you started with shell and background: true, and get a message whenever new lines match a pattern. Use it to react to a dev server becoming ready, a test failing in a watch run, or an error in a log, instead of polling.

- Pass the shellID and outputPath from that shell call. The monitor reads the output from the start, so lines printed before this call still count.
- Each check reports all new matching lines at once (up to ${limits.linesPerEvent} shown). Each report wakes the session.
- It stops when a line matches until, after maxEvents reports (default ${limits.defaultMaxEvents}), when the command exits, or after timeoutSeconds (default ${limits.defaultTimeoutSeconds}).
- Make pattern specific. A broad pattern on a chatty command uses up your context.
- Monitors run in memory and stop if OpenCode restarts. Stop one early with monitor_stop.`

const Input = Schema.Struct({
  shellID: Schema.String.annotate({ description: "shellID returned by a shell call made with background: true" }),
  outputPath: Schema.String.annotate({ description: "outputPath returned by the same shell call" }),
  pattern: Schema.String.annotate({
    description: "JavaScript regular expression. Matching output lines are reported.",
  }),
  until: Schema.optionalKey(Schema.String).annotate({
    description: "Regular expression that stops the monitor when a line matches it. That line is reported too.",
  }),
  maxEvents: Schema.optionalKey(Schema.Number).annotate({
    description: `Stop after this many reports (default ${limits.defaultMaxEvents}, at most ${limits.maxEvents})`,
  }),
  timeoutSeconds: Schema.optionalKey(Schema.Number).annotate({
    description: `Stop after this many seconds (default ${limits.defaultTimeoutSeconds}, at most ${limits.maxTimeoutSeconds})`,
  }),
})

const Output = Schema.Struct({ monitorID: Schema.String })

export function registerStartMonitor(tool: Plugin.Context["tool"], ports: MonitorPorts) {
  return tool.transform((editor) =>
    editor.add({
      name: "monitor",
      description,
      input: Input,
      output: Output,
      options: { codemode: false },
      execute: (input, context) => {
        // Nobody waits on an automation's calls, so a monitor started there would report to no one.
        if (context.automation !== undefined)
          return Effect.fail(new Tool.Error({ message: "monitor can't run inside an automation" }))
        return startMonitor(ports, { ...input, sessionID: context.sessionID }).pipe(
          Effect.map((started) => ({
            output: { monitorID: started.monitorID },
            content: `Monitor ${started.monitorID} is watching ${input.shellID} for /${input.pattern}/. You'll get a message when matching lines appear (at most ${started.rules.maxEvents} reports, for up to ${started.rules.timeoutSeconds} seconds). Don't poll; continue with other work or end your turn.`,
          })),
        )
      },
    }),
  )
}
