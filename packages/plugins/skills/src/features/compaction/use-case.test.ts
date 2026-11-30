import { describe, expect, test } from "bun:test"
import { skillMarker } from "./domain.js"
import { createSkillMemory } from "./use-case.js"

const options = { maxCharsPerSkill: 1_000, maxCharsTotal: 10_000 }
const text = (name: string) => `${skillMarker(name)}\nDo ${name}.\n</skill_content>`

describe("createSkillMemory", () => {
  test("has nothing to add for a session that used no skill, without reading its conversation", () => {
    const memory = createSkillMemory(options)
    expect(
      memory.reminder("ses_1", () => {
        throw new Error("should not be read")
      }),
    ).toBeUndefined()
  })

  test("adds a skill once the conversation no longer holds it", () => {
    const memory = createSkillMemory(options)
    memory.remember("ses_1", { id: "debug", name: "Debug", text: text("Debug") })
    expect(memory.reminder("ses_1", () => `user: /debug\n${text("Debug")}`)).toBeUndefined()
    expect(memory.reminder("ses_1", () => "summary: the user was debugging")).toContain("Do Debug.")
  })

  test("keeps sessions apart", () => {
    const memory = createSkillMemory(options)
    memory.remember("ses_1", { id: "debug", name: "Debug", text: text("Debug") })
    expect(memory.reminder("ses_2", () => "")).toBeUndefined()
  })

  test("a skill used again replaces its earlier text", () => {
    let clock = 0
    const memory = createSkillMemory(options, () => ++clock)
    memory.remember("ses_1", { id: "fix", name: "Fix", text: `${skillMarker("Fix")}\nFix 1.` })
    memory.remember("ses_1", { id: "fix", name: "Fix", text: `${skillMarker("Fix")}\nFix 2.` })
    const reminder = memory.reminder("ses_1", () => "") ?? ""
    expect(reminder).toContain("Fix 2.")
    expect(reminder).not.toContain("Fix 1.")
  })
})
