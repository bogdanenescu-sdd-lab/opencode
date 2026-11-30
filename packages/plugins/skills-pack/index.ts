import { Plugin } from "@opencode/plugin/effect"
import { Effect, Result, Schema } from "effect"
import { packSkills } from "./src/catalog.js"
import { registerSkills } from "./src/register.js"

const Options = Schema.Struct({
  exclude: Schema.optionalKey(Schema.Array(Schema.String)),
})

export default Plugin.define({
  id: "opencode.skills-pack",
  effect: Effect.fn("SkillsPack.plugin")(function* (ctx) {
    const options = Schema.decodeUnknownResult(Options)(ctx.options ?? {}, { onExcessProperty: "error" })
    if (Result.isFailure(options)) {
      yield* Effect.logWarning(`Skills pack is off. Invalid plugin options: ${options.failure.message}`)
      return
    }
    const known = new Set(packSkills.map((skill) => skill.id))
    const unknown = (options.success.exclude ?? []).filter((id) => !known.has(id))
    if (unknown.length > 0)
      yield* Effect.logWarning(
        `Skills pack: no skill named ${unknown.join(", ")} to exclude. It has ${[...known].join(", ")}.`,
      )
    const exclude = new Set(options.success.exclude ?? [])
    yield* ctx.skill.transform((editor) => registerSkills(editor, packSkills, exclude))
  }),
})
