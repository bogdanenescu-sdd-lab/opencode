import { Plugin } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import { createCatalog } from "./src/features/catalog/use-case.js"
import { readSettings } from "./src/shared/settings.js"

/** Skill fields this plugin applies. Each feature adds the fields it handles. */
const applied = new Set<string>()

export default Plugin.define({
  id: "opencode.skills",
  effect: Effect.fn("Skills.plugin")(function* (ctx) {
    const settings = readSettings(ctx.options)
    if (!settings.ok) {
      yield* Effect.logWarning(`Skills plugin is off. ${settings.errors.join("; ")}`)
      return
    }

    const catalog = createCatalog(
      {
        list: () =>
          ctx.skill
            .list()
            .pipe(Effect.map((result) => result.data.map((skill) => ({ id: skill.id, path: skill.path })))),
        read: (path) => Effect.tryPromise(() => Bun.file(path).text()).pipe(Effect.orElseSucceed(() => undefined)),
        warn: (message) => (settings.settings.warnUnapplied ? Effect.logWarning(message) : Effect.void),
      },
      applied,
    )

    // Skills from config folders load after plugins start, so the list is read again whenever OpenCode's changes.
    yield* ctx.event.subscribe({ types: ["skill.updated"] }).pipe(
      Stream.runForEach(() => catalog.refresh()),
      Effect.ignore,
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* catalog.refresh()
  }),
})
