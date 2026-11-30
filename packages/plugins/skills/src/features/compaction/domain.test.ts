import { describe, expect, test } from "bun:test"
import { keptSkillsPrompt, skillMarker, skillsToKeep, type UsedSkill } from "./domain.js"

const used = (name: string, at: number, length = 10): UsedSkill => ({
  id: name,
  name,
  at,
  text: `${skillMarker(name)}\n${"x".repeat(length)}\n</skill_content>`,
})
const options = { maxCharsPerSkill: 1_000, maxCharsTotal: 10_000 }

describe("skillsToKeep", () => {
  test("keeps nothing while each skill's text is still in the conversation, raw or as JSON", () => {
    const conversation = `${skillMarker("a")} and ${JSON.stringify(skillMarker("b"))}`
    expect(skillsToKeep([used("a", 1), used("b", 2)], conversation, options)).toEqual([])
  })

  test("keeps the skills a summary dropped, most recent first", () => {
    const kept = skillsToKeep(
      [used("old", 1), used("new", 2), used("still-here", 3)],
      skillMarker("still-here"),
      options,
    )
    expect(kept.map((skill) => skill.name)).toEqual(["new", "old"])
  })

  test("cuts each skill to its limit and stops at the total", () => {
    const kept = skillsToKeep([used("a", 3, 500), used("b", 2, 500), used("c", 1, 500)], "", {
      maxCharsPerSkill: 200,
      maxCharsTotal: 300,
    })
    expect(kept.map((skill) => [skill.name, skill.text.length])).toEqual([
      ["a", 200],
      ["b", 100],
    ])
    expect(kept[0].text).toEndWith("… [the rest of this skill was left out]")
  })
})

describe("keptSkillsPrompt", () => {
  test("says why the skills are repeated, then gives each one", () => {
    const text = keptSkillsPrompt([used("a", 1)])
    expect(text).toStartWith("These skills were used earlier in this session.")
    expect(text).toContain(skillMarker("a"))
  })
})
