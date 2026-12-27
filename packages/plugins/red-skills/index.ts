import { Plugin } from "@opencode/plugin/effect"
import { Effect, Result, Schema } from "effect"
import { redSkills, renamed } from "./src/catalog.js"
import { registerSkills } from "./src/register.js"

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
    const ids = new Set(redSkills.map((skill) => skill.id))
    const categories = new Set(redSkills.flatMap((skill) => (skill.category === "overview" ? [] : [skill.category])))
    // claude-red's IDs were the command names before `red:<area>:<topic>`; they still exclude the renamed command.
    const exclude = (options.success.exclude ?? []).map((id) => ({
      id,
      current: renamed[id.replace(/-part-\d+$/, "")],
    }))
    const unknownIds = exclude.filter((item) => item.current === undefined && !ids.has(item.id)).map((item) => item.id)
    const unknownCategories = (options.success.categories ?? []).filter((category) => !categories.has(category))
    for (const item of exclude.filter((item) => item.current !== undefined))
      yield* Effect.logWarning(`Red skills: "${item.id}" is now "${item.current}". Use the new name in exclude.`)
    if (unknownIds.length > 0)
      yield* Effect.logWarning(`Red skills: no skill named ${unknownIds.join(", ")} to exclude.`)
    if (unknownCategories.length > 0)
      yield* Effect.logWarning(
        `Red skills: no area ${unknownCategories.join(", ")}. The areas are ${[...categories].toSorted().join(", ")}.`,
      )
    yield* ctx.skill.transform((editor) =>
      registerSkills(editor, redSkills, {
        exclude: new Set(exclude.map((item) => item.current ?? item.id)),
        ...(options.success.categories ? { categories: new Set(options.success.categories) } : {}),
      }),
    )
  }),
})
