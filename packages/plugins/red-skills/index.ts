import { Plugin } from "@opencode/plugin/effect"
import { Effect, Result, Schema } from "effect"
import { redSkills } from "./src/catalog.js"
import { parentOf, registerSkills } from "./src/register.js"

const Options = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  categories: Schema.optionalKey(Schema.Array(Schema.String)),
  exclude: Schema.optionalKey(Schema.Array(Schema.String)),
})

export default Plugin.define({
  id: "opencode.red-skills",
  effect: Effect.fn("RedSkills.plugin")(function* (ctx) {
    const options = Schema.decodeUnknownResult(Options)(ctx.options ?? {}, { onExcessProperty: "error" })
    if (Result.isFailure(options)) {
      yield* Effect.logWarning(`Red skills are off. Invalid plugin options: ${options.failure.message}`)
      return
    }
    if (options.success.enabled === false) return
    const ids = new Set(redSkills.map((skill) => parentOf(skill.id)))
    const categories = new Set(redSkills.map((skill) => skill.category))
    const unknownIds = (options.success.exclude ?? []).filter((id) => !ids.has(id))
    const unknownCategories = (options.success.categories ?? []).filter((category) => !categories.has(category))
    if (unknownIds.length > 0)
      yield* Effect.logWarning(`Red skills: no skill named ${unknownIds.join(", ")} to exclude.`)
    if (unknownCategories.length > 0)
      yield* Effect.logWarning(
        `Red skills: no category ${unknownCategories.join(", ")}. The categories are ${[...categories].toSorted().join(", ")}.`,
      )
    yield* ctx.skill.transform((editor) =>
      registerSkills(editor, redSkills, {
        exclude: new Set(options.success.exclude ?? []),
        ...(options.success.categories ? { categories: new Set(options.success.categories) } : {}),
      }),
    )
  }),
})
