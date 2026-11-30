import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { budgetSkillLists, budgetSystemPrompt, createUsage } from "./use-case.js"

describe("createUsage", () => {
  test("starts from the saved counts and saves each new use", async () => {
    const saved: Array<Record<string, number>> = []
    const usage = await Effect.runPromise(
      createUsage({
        load: () => Effect.succeed({ debug: 3 }),
        save: (counts) => Effect.sync(() => void saved.push(counts)),
      }),
    )
    expect(usage.uses("debug")).toBe(3)
    await Effect.runPromise(usage.record("debug"))
    await Effect.runPromise(usage.record("verify"))
    expect(usage.uses("debug")).toBe(4)
    expect(saved.at(-1)).toEqual({ debug: 4, verify: 1 })
  })

  test("counts that can't be read start from zero", async () => {
    const usage = await Effect.runPromise(
      createUsage({ load: () => Effect.succeed("garbage"), save: () => Effect.void }),
    )
    expect(usage.uses("debug")).toBe(0)
  })
})

describe("budgetSystemPrompt", () => {
  const list =
    "<available_skills>\n  <skill>\n    <id>a</id>\n    <name>A</name>\n    <description>Does a.</description>\n  </skill>\n</available_skills>"

  test("rewrites only the part holding the list", () => {
    const system = [
      { type: "text", text: "You are helpful." },
      { type: "text", text: `Intro\n${list}` },
    ]
    budgetSystemPrompt(system, {
      whenToUse: () => "Always.",
      uses: () => 0,
      options: { maxDescriptionChars: 1_536, budgetChars: 8_000 },
    })
    expect(system[0].text).toBe("You are helpful.")
    expect(system[1].text).toContain("<description>Does a.\nWhen to use: Always.</description>")
  })

  test("leaves a list it can't read as it is", () => {
    const odd = "<available_skills>\n<skill id='a'/>\n</available_skills>"
    const system = [{ type: "text", text: odd }]
    budgetSystemPrompt(system, {
      whenToUse: () => "Always.",
      uses: () => 0,
      options: { maxDescriptionChars: 1_536, budgetChars: 8_000 },
    })
    expect(system[0].text).toBe(odd)
  })

  test("leaves out skills that aren't offered yet, and uses a replacement name and description", () => {
    const two =
      "<available_skills>\n  <skill>\n    <id>a</id>\n    <name>A</name>\n    <description>Does a.</description>\n  </skill>\n  <skill>\n    <id>b</id>\n    <name>B</name>\n    <description>Does b.</description>\n  </skill>\n</available_skills>"
    const system = [{ type: "text", text: two }]
    budgetSystemPrompt(system, {
      whenToUse: () => undefined,
      uses: () => 0,
      options: { maxDescriptionChars: 1_536, budgetChars: 8_000 },
      visible: (id) => id !== "b",
      override: (id) => (id === "a" ? { name: "Company A", description: "Our a." } : undefined),
    })
    expect(system[0].text).toContain("<name>Company A</name>\n    <description>Our a.</description>")
    expect(system[0].text).not.toContain("<id>b</id>")
  })
})

// The entry form OpenCode uses in its skill list and in the updates it adds mid-session.
const entry = (id: string, description: string) =>
  `  <skill>\n    <id>${id}</id>\n    <name>${id}</name>\n    <description>${description}</description>\n  </skill>`
const rules = { whenToUse: () => undefined, uses: () => 0, options: { maxDescriptionChars: 1_536, budgetChars: 8_000 } }

describe("budgetSkillLists", () => {
  const list = `Skills...\n<available_skills>\n${entry("a", "Does a.")}\n</available_skills>`
  const added = `New skills are available in addition to those previously listed:\n${entry("b", "Does b.")}\n${entry("c", "Does c.")}`

  test("applies the same rules to a mid-session update as to the list", () => {
    const [first, second] = budgetSkillLists([list, added], {
      ...rules,
      visible: (id) => id !== "c",
      override: (id) => (id === "b" ? { name: "Company B", description: "Our b." } : undefined),
    })
    expect(first).toBe(list)
    expect(second).toContain("New skills are available in addition to those previously listed:")
    expect(second).toContain("<name>Company B</name>\n    <description>Our b.</description>")
    expect(second).not.toContain("<id>c</id>")
  })

  test("counts each skill once against the budget, across the list and its updates", () => {
    const changed = `The following skills have changed. Each entry replaces the previously listed skill with the same ID:\n${entry("a", "x".repeat(50))}`
    const [first, second] = budgetSkillLists([list, changed], {
      ...rules,
      uses: (id) => (id === "a" ? 0 : 5),
      options: { maxDescriptionChars: 1_536, budgetChars: 40 },
    })
    // Only `a` is left, with its latest description, and it is over budget, so both copies lose it.
    expect(first).toContain("    <id>a</id>\n    <name>a</name>\n  </skill>")
    expect(second).toContain("    <id>a</id>\n    <name>a</name>\n  </skill>")
  })

  test("texts without skill entries are returned as they are", () => {
    expect(
      budgetSkillLists(["You are helpful.", "The following skill IDs are no longer available: x."], rules),
    ).toEqual(["You are helpful.", "The following skill IDs are no longer available: x."])
  })
})
