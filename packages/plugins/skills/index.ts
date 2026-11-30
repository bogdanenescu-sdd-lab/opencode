import { Plugin } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import { createCatalog } from "./src/features/catalog/use-case.js"
import { appliedFields as commandFields, createSkillCommands } from "./src/features/commands/use-case.js"
import { budgetSystemPrompt, createUsage, appliedFields as listingFields } from "./src/features/listing/use-case.js"
import { spawnRunner } from "./src/features/shell/adapters.js"
import { expandToolContent } from "./src/features/shell/tool-result.js"
import { appliedFields as shellFields, runSkillCommands } from "./src/features/shell/use-case.js"
import { readSettings } from "./src/shared/settings.js"

/** Skill fields this plugin applies. Each feature adds the fields it handles. */
const applied = new Set<string>([...commandFields, ...shellFields, ...listingFields])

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

    // OpenCode's session IDs are branded, so the features keep the brand they are given.
    type SessionID = Parameters<typeof ctx.session.prompt>[0]["sessionID"]

    // A skill's shell commands need the same permission as the shell tool's, so the user's rules and prompts apply.
    const runCommands = runSkillCommands<SessionID>(
      {
        allow: (input) =>
          ctx.permission.assert({
            sessionID: input.sessionID,
            action: "shell",
            // Every part must be allowed, so a compound command can't pass on a rule that covers only its start.
            resources: input.parts.length === 0 ? [input.command] : input.parts,
            save: input.parts.length === 0 ? [input.command] : input.parts,
          }),
        run: spawnRunner({ cwd: ctx.location.directory, timeoutMs: settings.settings.shellTimeoutMs }),
      },
      { enabled: settings.settings.shellCommands, maxOutputChars: settings.settings.shellMaxOutputChars },
    )

    const usage = yield* createUsage({
      load: () => ctx.storage.get("usage"),
      save: (counts) => ctx.storage.set("usage", counts),
    })

    // Keeps the list of skills in the system prompt within budget, before every model call.
    yield* ctx.session.hook("context", (input) =>
      Effect.sync(() =>
        budgetSystemPrompt(input.system, {
          whenToUse: (id) => catalog.get(id)?.whenToUse,
          uses: usage.uses,
          options: {
            maxDescriptionChars: settings.settings.listMaxDescriptionChars,
            budgetChars: settings.settings.listBudgetChars,
          },
        }),
      ),
    )

    const commands = createSkillCommands<SessionID>({
      existing: () =>
        ctx.command.list({ location }).pipe(Effect.map((result) => result.data.map((command) => command.name))),
      prompt: (input) => ctx.session.prompt({ sessionID: input.sessionID, text: input.text }),
      prepare: (input) =>
        usage
          .record(input.skill.id)
          .pipe(
            Effect.andThen(runCommands({ text: input.text, sessionID: input.sessionID, shell: input.skill.shell })),
          ),
      warn: Effect.logWarning,
      projectDirectory: ctx.location.directory,
    })
    yield* ctx.command.transform((editor) => {
      for (const definition of commands.definitions()) editor.add(definition)
    })

    // When the model loads a skill itself, its commands run before the model reads the result.
    yield* ctx.tool.hook("execute.after", (input) =>
      Effect.gen(function* () {
        if (input.tool !== "skill" || input.status !== "completed") return
        // The tool's input is unknown here; the skill tool takes `{ id }`.
        const id =
          typeof input.input === "object" && input.input !== null && "id" in input.input ? input.input.id : undefined
        const skill = typeof id === "string" ? catalog.get(id) : undefined
        if (typeof id === "string") yield* usage.record(id)
        const content = yield* expandToolContent(
          input.result.content,
          (text) => runCommands({ text, sessionID: input.sessionID, shell: skill?.shell }),
          (error) => `The skill "${String(id)}" was not loaded. ${error.message}`,
        )
        input.result = { ...input.result, content }
      }),
    )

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
