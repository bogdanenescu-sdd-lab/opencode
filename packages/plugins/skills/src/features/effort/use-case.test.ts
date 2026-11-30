import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { createSkillEffort } from "./use-case.js"

const model = { providerID: "openai", id: "gpt-x" }

function fixture(variants = [{ id: "high", settings: { reasoningEffort: "high" } }]) {
  const warnings: string[] = []
  const effort = createSkillEffort({
    variants: () => Effect.succeed(variants),
    warn: (message) => Effect.sync(() => void warnings.push(message)),
  })
  const apply = async (sessionID = "ses_1") => {
    const options: Record<string, unknown> = { temperature: 0.2 }
    await Effect.runPromise(effort.apply({ sessionID, model, options }))
    return options
  }
  return { effort, warnings, apply }
}

describe("createSkillEffort", () => {
  test("changes nothing until a skill with effort is active", async () => {
    const f = fixture()
    f.effort.activate("ses_1", "plain", undefined)
    expect(await f.apply()).toEqual({ temperature: 0.2 })
  })

  test("applies the active skill's effort in its session until cleared", async () => {
    const f = fixture()
    f.effort.activate("ses_1", "deep", "high")
    expect(await f.apply()).toEqual({ temperature: 0.2, reasoningEffort: "high" })
    expect(await f.apply("ses_2")).toEqual({ temperature: 0.2 })
    f.effort.clear("ses_1")
    expect(await f.apply()).toEqual({ temperature: 0.2 })
  })

  test("says once why an effort can't be applied", async () => {
    const f = fixture([])
    f.effort.activate("ses_1", "deep", "high")
    await f.apply()
    await f.apply()
    expect(f.warnings).toEqual([
      'Skill "deep" asks for effort "high", but the model has no "high" variant, so its effort isn\'t changed.',
    ])
  })
})
