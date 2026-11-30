import { Plugin } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import { createCatalog } from "./src/features/catalog/use-case.js"
import { appliedFields as commandFields, createSkillCommands } from "./src/features/commands/use-case.js"
import { readSettings } from "./src/shared/settings.js"

/** Skill fields this plugin applies. Each feature adds the fields it handles. */
const applied = new Set<string>([...commandFields])

export default Plugin.define({
  id: "opencode.skills",
  effect: Effect.fn("Skills.plugin")(function* (ctx) {
    const settings = readSettings(ctx.options)
    if (!settings.ok) {
      yield* Effect.logWarning(`Skills plugin is off. ${settings.errors.join("; ")}`)
      return
    }
    const location = { directory: ctx.location.directory }

    const catalog = createCatalog(
      {
        list: () =>
          ctx.skill.list({ location }).pipe(
            Effect.map((result) =>
              result.data.map((skill) => ({
                id: skill.id,
                path: skill.path,
                name: skill.name,
                description: skill.description,
                content: skill.content,
              })),
            ),
          ),
        read: (path) => Effect.tryPromise(() => Bun.file(path).text()).pipe(Effect.orElseSucceed(() => undefined)),
        warn: (message) => (settings.settings.warnUnapplied ? Effect.logWarning(message) : Effect.void),
      },
      applied,
    )

    // OpenCode's session IDs are branded, so the commands keep the brand they are given.
    const commands = createSkillCommands<Parameters<typeof ctx.session.prompt>[0]["sessionID"]>({
      existing: () =>
        ctx.command.list({ location }).pipe(Effect.map((result) => result.data.map((command) => command.name))),
      prompt: (input) => ctx.session.prompt({ sessionID: input.sessionID, text: input.text }),
      warn: Effect.logWarning,
      projectDirectory: ctx.location.directory,
    })
    yield* ctx.command.transform((editor) => {
      for (const definition of commands.definitions()) editor.add(definition)
    })

    const refresh = Effect.fn("Skills.refresh")(function* () {
      yield* catalog.refresh()
      yield* commands.update(catalog.all())
      yield* ctx.command.reload()
    })

    // Skills from config folders load after plugins start, so everything is worked out again whenever they change.
    yield* ctx.event.subscribe({ types: ["skill.updated"] }).pipe(
      Stream.runForEach(() => refresh()),
      Effect.ignore,
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* refresh()
  }),
})
