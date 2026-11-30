import { Agent, Model, Plugin, Skill, Tool } from "@opencode/plugin/effect"
import { Duration, Effect, Schedule, Schema, Stream } from "effect"
import os from "node:os"
import path from "node:path"
import { createCatalog } from "./src/features/catalog/use-case.js"
import { createSkillMemory } from "./src/features/compaction/use-case.js"
import { createSkillEffort, appliedFields as effortFields } from "./src/features/effort/use-case.js"
import { createSkillHooks, appliedFields as hookFields } from "./src/features/hooks/use-case.js"
import { createForkRunner, appliedFields as forkFields } from "./src/features/fork/use-case.js"
import { scanSkillFolder } from "./src/features/folders/adapters.js"
import { defaultManagedFolders } from "./src/features/folders/domain.js"
import { createFolderSkills, appliedFields as folderFields, type FoundSkill } from "./src/features/folders/use-case.js"
import { doctor, doctorReport } from "./src/features/doctor/domain.js"
import { Definition } from "./src/rpc.js"
import { fileSystemPorts } from "./src/features/install/adapters.js"
import { createInstaller } from "./src/features/install/use-case.js"
import { diskStore, httpFetch } from "./src/features/remote/adapters.js"
import { createRemoteSkills } from "./src/features/remote/use-case.js"
import { replaceSkillBlock } from "./src/features/commands/domain.js"
import { appliedFields as commandFields, createSkillCommands } from "./src/features/commands/use-case.js"
import { budgetSkillLists, createUsage, appliedFields as listingFields } from "./src/features/listing/use-case.js"
import { spawnRunner } from "./src/features/shell/adapters.js"
import { expandToolContent } from "./src/features/shell/tool-result.js"
import { appliedFields as shellFields, runSkillCommands } from "./src/features/shell/use-case.js"
import { appliedFields as limitFields, createToolLimits } from "./src/features/tool-limits/use-case.js"
import { readSettings } from "./src/shared/settings.js"
import { tuiCommands } from "./src/shared/tui-commands.js"
import type { SkillSpec } from "./src/features/catalog/domain.js"

/** Skill fields this plugin applies. Each feature adds the fields it handles. */
const applied = new Set<string>([
  ...commandFields,
  ...shellFields,
  ...listingFields,
  ...limitFields,
  ...forkFields,
  ...folderFields,
  ...effortFields,
  ...hookFields,
])

const toSkillInfo = Schema.decodeUnknownSync(Skill.Info)

/** File tools whose `path` input says which file a session is working on. */
const fileTools = new Set(["read", "write", "edit", "glob", "grep"])

/** Marks the prompts this plugin sends for a skill, so they aren't taken for the user's next message. */
const skillPromptKey = "opencode.skills.skill"
/** The filled-in skill text a `/skill-name` message carries, for the model in place of OpenCode's raw one. */
const skillBlockKey = "opencode.skills.block"

/** Text for a one-line label: on one line, and cut to a length a transcript row can show. */
function oneLine(text: string, max = 120) {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

/** A found skill in the shape OpenCode's skill list takes. */
function infoOf(skill: FoundSkill) {
  return {
    id: skill.id,
    name: skill.name,
    ...(skill.description === undefined ? {} : { description: skill.description }),
    ...(skill.autoinvoke === undefined ? {} : { autoinvoke: skill.autoinvoke }),
    path: skill.path,
    content: skill.content,
  }
}

/** A skill as OpenCode's skill tool shows it. */
function renderSkill(skill: SkillSpec) {
  return [
    `<skill_content name="${skill.name}">`,
    `# Skill: ${skill.name}`,
    "",
    skill.body.trim(),
    "",
    `Base directory for this skill: ${skill.directory}`,
    "Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.",
    "</skill_content>",
  ].join("\n")
}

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

    // Skills in subfolders of the project, found once a file there is used, and company-managed skills, which win
    // over any other skill with the same ID.
    const folders = createFolderSkills(
      {
        scan: scanSkillFolder,
        read: (file) => Effect.tryPromise(() => Bun.file(file).text()).pipe(Effect.orElseSucceed(() => undefined)),
      },
      {
        project: ctx.location.directory,
        managedFolders: settings.settings.managedSkillFolders ?? defaultManagedFolders(process.platform),
      },
    )
    yield* folders.loadManaged()
    yield* ctx.skill.transform((editor) => {
      for (const skill of folders.found()) {
        // A managed skill replaces one added before it; skills from config folders are added after plugins, and
        // the managed one wins over those where this plugin reads skills.
        if (folders.managed(skill.id) === undefined && editor.get(skill.id) !== undefined) continue
        editor.add(toSkillInfo(infoOf(skill)))
      }
    })

    // Skills from web indexes, refreshed in the background so OpenCode never waits for the network.
    const remote = createRemoteSkills(
      {
        fetch: httpFetch({ timeoutMs: 30_000 }),
        store: diskStore(
          path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"), "opencode", "skills-plugin"),
        ),
        warn: Effect.logWarning,
      },
      { sources: settings.settings.remoteSkills, maxFiles: 100, maxFileBytes: settings.settings.remoteMaxFileBytes },
    )
    yield* ctx.skill.transform((editor) => {
      for (const skill of remote.found()) if (editor.get(skill.id) === undefined) editor.add(toSkillInfo(infoOf(skill)))
    })
    if (settings.settings.remoteSkills.length > 0)
      yield* remote.refresh().pipe(
        Effect.flatMap((changed) => (changed ? ctx.skill.reload() : Effect.void)),
        Effect.repeat(Schedule.spaced(Duration.minutes(settings.settings.remoteRefreshMinutes))),
        Effect.forkScoped({ startImmediately: true }),
      )

    /** The skill with this ID as it applies: the managed one when there is one. */
    const skillOf = (id: string) => folders.managed(id) ?? catalog.get(id)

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
    const limits = createToolLimits(skillOf)
    // A skill's `effort` applies for the same span, through the session model's variant of that name.
    const effort = createSkillEffort({
      variants: (model) =>
        ctx.model.list({ location }).pipe(
          Effect.map(
            (result) =>
              result.data.find((item) => item.providerID === model.providerID && item.id === model.id)?.variants ?? [],
          ),
          Effect.orElseSucceed(() => []),
        ),
      warn: Effect.logWarning,
    })
    // A skill's `hooks` run for the rest of the session once it is loaded. Each command needs the `shell` permission,
    // checked part by part like the skill's own commands.
    const hooks = createSkillHooks<SessionID>(
      {
        allow: (input) =>
          ctx.permission.assert({
            sessionID: input.sessionID,
            action: "shell",
            resources: input.parts.length === 0 ? [input.command] : input.parts,
            save: input.parts.length === 0 ? [input.command] : input.parts,
          }),
        run: spawnRunner({ cwd: ctx.location.directory, timeoutMs: 60_000 }),
        warn: Effect.logWarning,
      },
      { cwd: ctx.location.directory, maxStopContinues: 3 },
    )
    /** Starts a skill's tool limits, effort and hooks in a session. */
    const activateSkill = (sessionID: SessionID, skillID: string) => {
      limits.activate(sessionID, skillID)
      effort.activate(sessionID, skillID, skillOf(skillID)?.effort)
      const skill = skillOf(skillID)
      if (skill !== undefined) hooks.activate(sessionID, skill)
    }
    yield* ctx.permission.hook("evaluate", (input) => Effect.sync(() => limits.evaluate(input)))
    yield* ctx.session.hook("prompt", (input) =>
      Effect.gen(function* () {
        if (input.metadata?.[skillPromptKey] === undefined) {
          limits.clear(input.sessionID)
          effort.clear(input.sessionID)
        }
        // UserPromptSubmit: what the hooks print is added to the prompt as context.
        const context = yield* hooks.promptSubmitted(input.sessionID, input.prompt.text)
        if (context !== undefined)
          input.prompt.text = `${input.prompt.text}\n\n<hook-context>\n${context}\n</hook-context>`
      }),
    )

    // Skills used in a session are attached again once a summary has replaced the conversation that held them.
    // Kept in the plugin's storage, so skills used before OpenCode restarted are still brought back.
    const memory = createSkillMemory(
      {
        maxCharsPerSkill: settings.settings.keepSkillChars,
        maxCharsTotal: settings.settings.keepSkillsTotalChars,
      },
      { load: ctx.storage.get, save: ctx.storage.set, remove: ctx.storage.remove },
      { maxSessions: 200, maxAgeMs: 30 * 24 * 60 * 60 * 1000 },
    )
    const rememberSkill = (sessionID: string, text: string) => {
      const start = text.indexOf('<skill_content name="')
      if (start === -1 || settings.settings.keepSkillChars === 0) return Effect.void
      const block = text.slice(start)
      const name = /^<skill_content name="([^"]*)">/.exec(block)?.[1] ?? ""
      const id = catalog.all().find((skill) => skill.name === name)?.id ?? name
      return memory.remember(sessionID, { id, name, text: block })
    }

    // Before every model call: keeps the list of skills within budget, takes out tools an active skill disallows, and
    // attaches skills a summary has dropped.
    yield* ctx.session.hook("context", (input) =>
      Effect.gen(function* () {
        // The system prompt's skill list, and the updates OpenCode adds as system messages when skills appear or change
        // mid-session, follow the same rules.
        const systemTexts = input.system.map((part) => (part.type === "text" ? part.text : ""))
        const updates = input.messages.flatMap((message, index) =>
          message.role === "system"
            ? [{ index, text: message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n") }]
            : [],
        )
        const rewritten = budgetSkillLists([...systemTexts, ...updates.map((update) => update.text)], {
          whenToUse: (id) => skillOf(id)?.whenToUse,
          visible: (id) => {
            const paths = skillOf(id)?.paths ?? []
            return paths.length === 0 || folders.pathsActive(input.sessionID, paths)
          },
          override: (id) => {
            const managed = folders.managed(id)
            return managed === undefined ? undefined : { name: managed.name, description: managed.description }
          },
          uses: usage.uses,
          options: {
            maxDescriptionChars: settings.settings.listMaxDescriptionChars,
            budgetChars: settings.settings.listBudgetChars,
          },
        })
        input.system.forEach((part, index) => {
          if (part.type === "text" && part.text !== rewritten[index])
            input.system[index] = { ...part, text: rewritten[index] }
        })
        updates.forEach((update, position) => {
          const text = rewritten[systemTexts.length + position]
          const message = input.messages[update.index]
          if (text === update.text || message.role !== "system") return
          input.messages[update.index] = { ...message, content: [{ type: "text", text }] }
        })
        // A `/skill-name` message carries the filled-in skill text; it replaces the raw text OpenCode attached.
        input.messages.forEach((message, index) => {
          const block = message.metadata?.[skillBlockKey]
          if (message.role !== "user" || typeof block !== "string") return
          const name = /^<skill_content name="([^"]*)">/.exec(block)?.[1] ?? ""
          const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("")
          const media = message.content.filter((part) => part.type !== "text")
          input.messages[index] = {
            ...message,
            content: [{ type: "text", text: replaceSkillBlock(text, name, block) }, ...media],
          }
        })
        for (const name of limits.hiddenTools(input.sessionID)) delete input.tools[name]
        yield* effort.apply({ sessionID: input.sessionID, model: input.model, options: input.options })
        const reminder = yield* memory.reminder(input.sessionID, () => JSON.stringify(input.messages))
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
      activate: activateSkill,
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
                // The terminal UI shows only this label, so it carries the start of the subagent's answer.
                description: oneLine(
                  `/${input.skill.id} (subagent): ${outcome.text.split("\n").filter((line) => line.trim() !== "")[1] ?? outcome.text}`,
                ),
              }),
        ),
        Effect.asVoid,
      )

    const commands = createSkillCommands<SessionID>({
      existing: () =>
        ctx.command.list({ location }).pipe(Effect.map((result) => result.data.map((command) => command.name))),
      prompt: (input) => {
        const skill = skillOf(input.skillID)
        if (skill?.context === "fork")
          return forkCommand({ sessionID: input.sessionID, skill, text: `${input.typed}\n\n${input.block}` })
        // The transcript shows what was typed, with the skill attached; the filled-in text goes to the model in its
        // place (see the context hook).
        return ctx.session
          .prompt({
            sessionID: input.sessionID,
            text: input.typed,
            skills: [{ id: Skill.ID.make(input.skillID) }],
            metadata: { [skillPromptKey]: input.skillID, [skillBlockKey]: input.block },
          })
          .pipe(Effect.tap(() => rememberSkill(input.sessionID, input.block)))
      },
      prepare: (input) =>
        usage.record(input.skill.id).pipe(
          // Running a command is a new message from the user, so earlier skills' rules end here.
          Effect.tap(() =>
            Effect.sync(() => {
              limits.clear(input.sessionID)
              effort.clear(input.sessionID)
              // A skill that runs as a subagent is limited in its own session, not in this one.
              if (input.skill.context !== "fork") activateSkill(input.sessionID, input.skill.id)
            }),
          ),
          Effect.andThen(runCommands({ text: input.text, sessionID: input.sessionID, shell: input.skill.shell })),
        ),
      warn: Effect.logWarning,
      projectDirectory: ctx.location.directory,
      reserved: tuiCommands,
    })
    yield* ctx.command.transform((editor) => {
      for (const definition of commands.definitions()) editor.add(definition)
    })

    const doctorInput = () => ({
      skills: catalog.all().map((skill) => folders.managed(skill.id) ?? skill),
      applied,
      budget: {
        maxDescriptionChars: settings.settings.listMaxDescriptionChars,
        budgetChars: settings.settings.listBudgetChars,
      },
      uses: usage.uses,
      noCommand: commands.clashing(),
      managed: new Set(catalog.all().flatMap((skill) => (folders.managed(skill.id) ? [skill.id] : []))),
      unknownRules: limits.unknownRules,
      unsupportedHooks: hooks.unsupported,
    })

    // `/skill install|list|update|remove` puts skills where OpenCode reads them, and reports in the session.
    const installer = createInstaller(
      fileSystemPorts({
        fetch: httpFetch({ timeoutMs: 30_000 }),
        maxFileBytes: settings.settings.remoteMaxFileBytes,
        cloneTimeoutMs: 120_000,
      }),
      {
        project: path.join(ctx.location.directory, ".opencode", "skills"),
        user: path.join(
          process.env.OPENCODE_CONFIG_DIR ??
            path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "opencode"),
          "skills",
        ),
        cwd: ctx.location.directory,
      },
    )
    // The terminal UI's skills page reads the report and runs `/skill` actions through the plugin's RPC.
    const rpc = yield* ctx.rpc
      .register(Definition, {
        report: () =>
          Effect.gen(function* () {
            const report = doctor(doctorInput())
            const installed = new Map((yield* installer.installed()).map((entry) => [entry.name, entry]))
            return {
              ...report,
              rows: report.rows.map((row) => {
                const entry = installed.get(row.id)
                return entry === undefined
                  ? row
                  : { ...row, installed: { scope: entry.scope, source: entry.source, installedAt: entry.installedAt } }
              }),
            }
          }),
        run: (input) => installer.run(input.text),
      })
      .pipe(Effect.orDie)
    const changed = () => rpc.events.emit("changed", {}).pipe(Effect.ignore)

    yield* ctx.command.transform((editor) =>
      editor.add({
        name: "skill",
        description: "doctor|install|list|update|remove skills: install <git URL | index URL | folder> [--user]",
        execute: (input) =>
          (/^\s*doctor\b/.test(input.prompt.text)
            ? Effect.sync(() => doctorReport(doctorInput()))
            : installer.run(input.prompt.text)
          ).pipe(
            // The terminal UI shows only the label of a message like this, so the label says what happened.
            Effect.flatMap((reply) =>
              ctx.session.synthetic({
                sessionID: input.sessionID,
                text: reply.text,
                description: oneLine(`/skill ${input.prompt.text.trim().split(/\s+/)[0] ?? ""}: ${reply.summary}`),
              }),
            ),
            Effect.asVoid,
          ),
      }),
    )

    // PreToolUse: a hook that exits with 2 stops the tool, and the model is told why.
    yield* ctx.tool.hook("execute.before", (input) =>
      Effect.gen(function* () {
        const reason = yield* hooks.beforeTool(input.sessionID, input.tool, input.input)
        if (reason !== undefined) return yield* new Tool.Error({ message: `A skill hook blocked this: ${reason}` })
      }),
    )
    // PostToolUse: what a hook that exits with 2 says is added to the tool's result for the model.
    yield* ctx.tool.hook("execute.after", (input) =>
      Effect.gen(function* () {
        if (input.status !== "completed") return
        const feedback = yield* hooks.afterTool(input.sessionID, input.tool, input.input, input.result.content)
        if (feedback === undefined) return
        const note = `A skill hook said about this result: ${feedback}`
        const content = input.result.content
        input.result = {
          ...input.result,
          content:
            typeof content === "string" || content === undefined
              ? `${content ?? ""}\n\n${note}`
              : [...content, { type: "text", text: note }],
        }
      }),
    )
    // Stop: a hook that exits with 2 keeps the session going with its reason, a few times at most.
    yield* ctx.session.hook("experimental.idle", (input) =>
      Effect.gen(function* () {
        const reason = yield* hooks.stopping(input.sessionID)
        if (reason === undefined) return
        yield* ctx.session
          .synthetic({
            sessionID: input.sessionID,
            text: `A skill's Stop hook asks you to continue: ${reason}`,
            description: "Skill Stop hook",
          })
          .pipe(Effect.ignore)
      }),
    )

    // A file a tool used tells which subfolders' skills may apply, and which skills' `paths` match.
    yield* ctx.tool.hook("execute.after", (input) =>
      Effect.gen(function* () {
        if (!fileTools.has(input.tool)) return
        const file =
          typeof input.input === "object" && input.input !== null && "path" in input.input
            ? input.input.path
            : undefined
        if (typeof file !== "string" || file === "") return
        if (yield* folders.touch(input.sessionID, file)) yield* ctx.skill.reload()
      }),
    )

    // When the model loads a skill itself, its commands run before the model reads the result.
    yield* ctx.tool.hook("execute.after", (input) =>
      Effect.gen(function* () {
        if (input.tool !== "skill" || input.status !== "completed") return
        // The tool's input is unknown here; the skill tool takes `{ id }`.
        const id =
          typeof input.input === "object" && input.input !== null && "id" in input.input ? input.input.id : undefined
        const skill = typeof id === "string" ? skillOf(id) : undefined
        // A managed skill replaces a skill with the same ID that OpenCode loaded instead.
        const managed = typeof id === "string" ? folders.managed(id) : undefined
        if (managed !== undefined) input.result = { ...input.result, content: renderSkill(managed) }
        if (typeof id === "string") {
          yield* usage.record(id)
          if (skill?.context !== "fork") activateSkill(input.sessionID, id)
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
        yield* rememberSkill(input.sessionID, text)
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
        const events = hooks.unsupported(skill).filter((event) => !reportedRules.has(`${skill.id}\u0000hook:${event}`))
        for (const event of events) reportedRules.add(`${skill.id}\u0000hook:${event}`)
        if (events.length > 0)
          yield* Effect.logWarning(
            `Skill "${skill.id}": hooks for ${events.join(", ")} don't run in OpenCode; PreToolUse, PostToolUse, UserPromptSubmit and Stop do.`,
          )
        const unknown = limits.unknownRules(skill).filter((rule) => !reportedRules.has(`${skill.id}\u0000${rule}`))
        for (const rule of unknown) reportedRules.add(`${skill.id}\u0000${rule}`)
        if (unknown.length > 0)
          yield* Effect.logWarning(
            `Skill "${skill.id}": tool rules ${unknown.join(", ")} name tools the skills plugin doesn't know; they are checked as OpenCode permission actions of that name.`,
          )
      }
      yield* commands.update(catalog.all().map((skill) => folders.managed(skill.id) ?? skill))
      yield* ctx.command.reload()
      yield* changed()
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
