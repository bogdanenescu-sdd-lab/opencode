import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { budgetSystemPrompt, createUsage } from "./use-case.js"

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
