// The slash commands: what the person typed is parsed (parse.ts), carried out (use-case.ts), and the outcome is shown
// in the session as a message of its own.

import type { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { COMMANDS, type CommandName } from "../../shared/catalog.js"
import { parse } from "./parse.js"
import { type Deps, execute } from "./use-case.js"

export function registerCommands(command: Plugin.Context["command"], session: Plugin.Context["session"], deps: Deps) {
  return command.transform((editor) => {
    for (const name of Object.keys(COMMANDS) as CommandName[])
      editor.add({
        name,
        description: COMMANDS[name],
        execute: (input) =>
          execute(parse(name, input.prompt.text), deps).pipe(
            Effect.flatMap((text) =>
              session.synthetic({
                sessionID: input.sessionID,
                text,
                // The terminal UI shows only this label for a message like this one.
                description: `/${name}: ${firstLine(text)}`,
              }),
            ),
            Effect.asVoid,
          ),
      })
  })
}

function firstLine(text: string) {
  const line = text.split("\n").find((item) => item.trim() !== "") ?? ""
  return line.length > 120 ? `${line.slice(0, 117)}...` : line
}
