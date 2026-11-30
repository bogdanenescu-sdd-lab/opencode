import { Agent, Model, Plugin } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import { createCatalog } from "./src/features/catalog/use-case.js"
import { createSkillMemory } from "./src/features/compaction/use-case.js"
import { createForkRunner, appliedFields as forkFields } from "./src/features/fork/use-case.js"
import { appliedFields as commandFields, createSkillCommands } from "./src/features/commands/use-case.js"
import { budgetSystemPrompt, createUsage, appliedFields as listingFields } from "./src/features/listing/use-case.js"
import { spawnRunner } from "./src/features/shell/adapters.js"
import { expandToolContent } from "./src/features/shell/tool-result.js"
import { appliedFields as shellFields, runSkillCommands } from "./src/features/shell/use-case.js"
import { appliedFields as limitFields, createToolLimits } from "./src/features/tool-limits/use-case.js"
import { readSettings } from "./src/shared/settings.js"
import type { SkillSpec } from "./src/features/catalog/domain.js"

/** Skill fields this plugin applies. Each feature adds the fields it handles. */
const applied = new Set<string>([...commandFields, ...shellFields, ...listingFields, ...limitFields, ...forkFields])

/** Marks the prompts this plugin sends for a skill, so they aren't taken for the user's next message. */
const skillPromptKey = "opencode.skills.skill"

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

    // A skill's `allowed-tools` and `disallowed-tools` apply from when it is loaded until the user's next message.
    const limits = createToolLimits(catalog.get)
    yield* ctx.permission.hook("evaluate", (input) => Effect.sync(() => limits.evaluate(input)))
    yield* ctx.session.hook("prompt", (input) =>
      Effect.sync(() => {
        if (input.metadata?.[skillPromptKey] === undefined) limits.clear(input.sessionID)
      }),
    )

    // Skills used in a session are attached again once a summary has replaced the conversation that held them.
    const memory = createSkillMemory({
      maxCharsPerSkill: settings.settings.keepSkillChars,
      maxCharsTotal: settings.settings.keepSkillsTotalChars,
    })
    const rememberSkill = (sessionID: string, text: string) => {
      const start = text.indexOf('<skill_content name="')
      if (start === -1 || settings.settings.keepSkillChars === 0) return
      const block = text.slice(start)
      const name = /^<skill_content name="([^"]*)">/.exec(block)?.[1] ?? ""
      const id = catalog.all().find((skill) => skill.name === name)?.id ?? name
      memory.remember(sessionID, { id, name, text: block })
    }

    // Before every model call: keeps the list of skills within budget, takes out tools an active skill disallows, and
    // attaches skills a summary has dropped.
    yield* ctx.session.hook("context", (input) =>
      Effect.sync(() => {
        budgetSystemPrompt(input.system, {
          whenToUse: (id) => catalog.get(id)?.whenToUse,
          uses: usage.uses,
          options: {
            maxDescriptionChars: settings.settings.listMaxDescriptionChars,
            budgetChars: settings.settings.listBudgetChars,
          },
        })
        for (const name of limits.hiddenTools(input.sessionID)) delete input.tools[name]
        const reminder = memory.reminder(input.sessionID, () => JSON.stringify(input.messages))
        if (reminder !== undefined) input.system.push({ type: "text", text: reminder })
      }),
    )

    // Skills with `context: fork` run as a subagent in a session of their own.
    const runFork = createForkRunner<SessionID, Model.Ref, { readonly directory: (typeof ctx.location)["directory"] }>({
      parentOf: (sessionID) =>
        ctx.session
          .get({ sessionID })
          .pipe(
            Effect.map((session) => ({ model: session.model, location: { directory: session.location.directory } })),
          ),
      parseModel: Model.Ref.parse,
      create: (input) =>
        ctx.session
          .create({
            ...(input.parentID === undefined ? {} : { parentID: input.parentID }),
            location: input.location,
            title: input.title,
            agent: Agent.ID.make(input.agent),
            ...(input.model === undefined ? {} : { model: input.model }),
            permissions: [...input.permissions],
          })
          .pipe(Effect.map((session) => session.id)),
      activate: limits.activate,
      prompt: (sessionID, text) => ctx.session.prompt({ sessionID, text }),
      wait: (sessionID) => ctx.session.wait({ sessionID }),
      messages: (sessionID) => ctx.session.context({ sessionID }),
    })
    // A subagent in the background reports back by itself; one that was waited for is reported here.
    const forkCommand = (input: { readonly sessionID: SessionID; readonly skill: SkillSpec; readonly text: string }) =>
      runFork({ parentID: input.sessionID, skill: input.skill, text: input.text }).pipe(
        Effect.flatMap((outcome) =>
          outcome.kind === "started"
            ? Effect.void
            : ctx.session.synthetic({
                sessionID: input.sessionID,
                text: outcome.text,
                description: `/${input.skill.id}`,
              }),
        ),
        Effect.asVoid,
      )

    const commands = createSkillCommands<SessionID>({
      existing: () =>
        ctx.command.list({ location }).pipe(Effect.map((result) => result.data.map((command) => command.name))),
      prompt: (input) => {
        const skill = catalog.get(input.skillID)
        if (skill?.context === "fork") return forkCommand({ sessionID: input.sessionID, skill, text: input.text })
        return ctx.session
          .prompt({
            sessionID: input.sessionID,
            text: input.text,
            metadata: { [skillPromptKey]: input.skillID },
          })
          .pipe(Effect.tap(() => Effect.sync(() => rememberSkill(input.sessionID, input.text))))
      },
      prepare: (input) =>
        usage.record(input.skill.id).pipe(
          // Running a command is a new message from the user, so earlier skills' rules end here.
          Effect.tap(() =>
            Effect.sync(() => {
              limits.clear(input.sessionID)
              // A skill that runs as a subagent is limited in its own session, not in this one.
              if (input.skill.context !== "fork") limits.activate(input.sessionID, input.skill.id)
            }),
          ),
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
        if (typeof id === "string") {
          yield* usage.record(id)
          if (skill?.context !== "fork") limits.activate(input.sessionID, id)
        }
        const content = yield* expandToolContent(
          input.result.content,
          (text) => runCommands({ text, sessionID: input.sessionID, shell: skill?.shell }),
          (error) => `The skill "${String(id)}" was not loaded. ${error.message}`,
        )
        const text =
          typeof content === "string"
            ? content
            : (content ?? []).map((part) => ("text" in part ? part.text : "")).join("\n")
        // A skill that runs as a subagent answers in place of its instructions, like the subagent tool.
        if (skill?.context === "fork" && text.includes("<skill_content")) {
          const outcome = yield* runFork({ parentID: input.sessionID, skill, text })
          input.result = { ...input.result, content: outcome.text }
          return
        }
        input.result = { ...input.result, content }
        rememberSkill(input.sessionID, text)
      }),
    )

    const reportedRules = new Set<string>()
    const refresh = Effect.fn("Skills.refresh")(function* () {
      yield* catalog.refresh()
      for (const skill of catalog.all()) {
        if (skill.model !== undefined && skill.context !== "fork" && !reportedRules.has(`${skill.id}\u0000model`)) {
          reportedRules.add(`${skill.id}\u0000model`)
          yield* Effect.logWarning(
            `Skill "${skill.id}": "model" only applies to skills with "context: fork" in OpenCode; it is ignored here.`,
          )
        }
        const unknown = limits.unknownRules(skill).filter((rule) => !reportedRules.has(`${skill.id}\u0000${rule}`))
        for (const rule of unknown) reportedRules.add(`${skill.id}\u0000${rule}`)
        if (unknown.length > 0)
          yield* Effect.logWarning(
            `Skill "${skill.id}": tool rules ${unknown.join(", ")} name tools the skills plugin doesn't know; they are checked as OpenCode permission actions of that name.`,
          )
      }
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
