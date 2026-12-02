import type { ModelRef } from "./domain.js"

/**
 * Ties a shell command to the Session whose agent asked for it, and so to the model. The shell tool call is seen
 * first, with its Session; the command it starts is seen next, with only its text. Commands a person runs, such as
 * `!` commands, come from no tool call, so they are not attributed.
 */
export function makeAttribution() {
  const models = new Map<string, ModelRef>()
  const calls = new Map<string, { readonly sessionID: string; readonly call: { readonly input: unknown } }>()
  return {
    /** A Session's agent asked a model; its later commands are attributed to that model. */
    requested(sessionID: string, model: ModelRef) {
      models.set(sessionID, { providerID: model.providerID, id: model.id })
    },
    /** A tool call is starting. The call is kept rather than its command, since later hooks may still change it. */
    started(call: { readonly id: string; readonly tool: string; readonly sessionID: string; readonly input: unknown }) {
      if (call.tool === "shell") calls.set(call.id, { sessionID: call.sessionID, call })
    },
    ended(id: string) {
      calls.delete(id)
    },
    /** The agent's call starting this command, if any, with its Session's model when one is known. */
    take(command: string) {
      const found = [...calls].find(([, entry]) => commandOf(entry.call.input) === command)
      if (found === undefined) return undefined
      calls.delete(found[0])
      return { model: models.get(found[1].sessionID) }
    },
  }
}

function commandOf(input: unknown) {
  return typeof input === "object" && input !== null && "command" in input ? input.command : undefined
}
