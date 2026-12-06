import type { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"

/**
 * A stand-in for the plugin context that records what the plugin registers: its commands, tools, skills and RPC
 * handlers, the messages its commands post and the RPC events it sends. OpenCode's real context exists only inside a
 * running OpenCode host, the reason the other fork plugins test with stand-ins too.
 */
export function recordingContext(directory: string) {
  const commands = new Map<string, { description?: string; execute: (input: never) => Effect.Effect<void, unknown> }>()
  const tools = new Map<string, { description: string; execute: (input: never, context: never) => Effect.Effect<{ content: string }> }>()
  const skills = new Map<string, { id: string; name: string; description?: string; content: string }>()
  const messages: { sessionID: string; text: string; description?: string }[] = []
  const handlers = new Map<string, Record<string, (input: never) => Effect.Effect<unknown>>>()
  const events: { id: string; name: string; data: unknown }[] = []
  const registration = Effect.succeed({ dispose: Effect.void })
  const context = {
    location: { directory },
    command: {
      transform: (callback: (editor: { add: (definition: never) => void }) => void) =>
        Effect.sync(() => callback({ add: (definition: { name: string }) => commands.set(definition.name, definition as never) } as never)).pipe(
          Effect.andThen(registration),
        ),
    },
    tool: {
      transform: (callback: (editor: never) => void) =>
        Effect.sync(() => callback({ add: (definition: { name: string }) => tools.set(definition.name, definition as never) } as never)).pipe(
          Effect.andThen(registration),
        ),
    },
    skill: {
      transform: (callback: (editor: never) => void) =>
        Effect.sync(() =>
          callback({
            get: (id: string) => skills.get(id),
            add: (skill: { id: string; name: string; content: string }) => skills.set(skill.id, skill),
          } as never),
        ).pipe(Effect.andThen(registration)),
    },
    rpc: {
      register: (definition: { id: string }, methods: Record<string, (input: never) => Effect.Effect<unknown>>) =>
        Effect.sync(() => {
          handlers.set(definition.id, methods)
          return { dispose: Effect.void, events: { emit: (name: string, data: unknown) => Effect.sync(() => events.push({ id: definition.id, name, data })) } }
        }),
    },
    session: {
      synthetic: (input: { sessionID: string; text: string; description?: string }) =>
        Effect.sync(() => {
          messages.push(input)
          return {}
        }),
    },
  }
  return { context: context as unknown as Plugin.Context, commands, tools, skills, messages, handlers, events }
}

/** Loads a plugin into the stand-in. */
export function load(plugin: Plugin.Plugin, context: Plugin.Context) {
  return Effect.runPromise(Effect.scoped(plugin.effect(context)))
}

/** Runs one of the recorded commands as if a person typed `/<name> <text>`. */
export function typed(command: { execute: (input: never) => Effect.Effect<void, unknown> }, text: string) {
  return Effect.runPromise(command.execute({ sessionID: "ses_test", prompt: { text }, delivery: "steer" } as never) as Effect.Effect<void>)
}
