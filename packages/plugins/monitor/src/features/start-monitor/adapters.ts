import { Tool, type Plugin } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import type { Notifier, OutputSource, ShellExits } from "./ports.js"

export const fileOutputSource: OutputSource = {
  read: (path, offset) =>
    Effect.tryPromise({
      try: async () => {
        const file = Bun.file(path)
        // The shell may not have created the file yet.
        if (!(await file.exists())) return { text: "", offset }
        const size = file.size
        // A smaller file was truncated or replaced: start over.
        if (size < offset) return { text: await file.text(), offset: size }
        if (size === offset) return { text: "", offset }
        return { text: await file.slice(offset, size).text(), offset: size }
      },
      catch: (error) => new Tool.Error({ message: `Unable to read ${path}`, error }),
    }),
}

export function sessionNotifier(session: Plugin.Context["session"]): Notifier {
  return {
    notify: (sessionID, text, options) =>
      // A session deleted while its monitor ran has no one left to tell.
      session.synthetic({ sessionID, text, description: "Monitor event", resume: options.resume }).pipe(Effect.ignore),
  }
}

export function shellExits(event: Plugin.Context["event"]): ShellExits {
  return {
    wait: (shellID) =>
      event.subscribe({ types: ["shell.exited"] }).pipe(
        Stream.filter((exited) => exited.data.id === shellID),
        Stream.take(1),
        Stream.runDrain,
        Effect.catchCause(() => Effect.never),
      ),
  }
}
