import { describe, expect, test } from "bun:test"
import { budgetListing, readListing, writeListing } from "./domain.js"

// The shape OpenCode renders (packages/core/src/skill/instructions.ts).
const listing = (skills: ReadonlyArray<[string, string, string]>) =>
  [
    "Skills provide specialized instructions and workflows for specific tasks.",
    "Use the skill tool to load a skill when a task matches its description.",
    "<available_skills>",
    ...skills.flatMap(([id, name, description]) => [
      "  <skill>",
      `    <id>${id}</id>`,
      `    <name>${name}</name>`,
      `    <description>${description}</description>`,
      "  </skill>",
    ]),
    "</available_skills>",
  ].join("\n")

const options = { maxDescriptionChars: 1_536, budgetChars: 8_000 }
const none = () => undefined
const zero = () => 0

describe("readListing and writeListing", () => {
  test("read every skill, and write the same text back when nothing changes", () => {
    const text = listing([
      ["a", "A", "Does a."],
      ["b", "B", "Does b.\nOn two lines."],
    ])
    const entries = readListing(text)
    expect(entries).toEqual([
      { id: "a", name: "A", description: "Does a." },
      { id: "b", name: "B", description: "Does b.\nOn two lines." },
    ])
    expect(writeListing(text, entries ?? [])).toBe(text)
  })

  test("text without a list has none", () => {
    expect(readListing("No skills are currently available.")).toBeUndefined()
  })

  test("a skill without a description is written with its ID and name only", () => {
    const text = writeListing(listing([["a", "A", "Does a."]]), [{ id: "a", name: "A", description: "" }])
    expect(text).toContain("  <skill>\n    <id>a</id>\n    <name>A</name>\n  </skill>")
    expect(text).not.toContain("<description>")
  })
})

describe("budgetListing", () => {
  const entries = [
    { id: "a", name: "A", description: "a".repeat(40) },
    { id: "b", name: "B", description: "b".repeat(30) },
    { id: "c", name: "C", description: "c".repeat(20) },
  ]

  test("adds when_to_use to the description", () => {
    const result = budgetListing([{ id: "a", name: "A", description: "Does a." }], {
      whenToUse: (id) => (id === "a" ? "When a is asked for." : undefined),
      uses: zero,
      options,
    })
    expect(result[0].description).toBe("Does a.\nWhen to use: When a is asked for.")
  })

  test("caps each description", () => {
    const result = budgetListing(entries, {
      whenToUse: none,
      uses: zero,
      options: { ...options, maxDescriptionChars: 10 },
    })
    expect(result.map((item) => item.description)).toEqual(["aaaaaaaaa…", "bbbbbbbbb…", "ccccccccc…"])
  })

  test("within budget, nothing is dropped", () => {
    expect(budgetListing(entries, { whenToUse: none, uses: zero, options: { ...options, budgetChars: 90 } })).toEqual(
      entries,
    )
  })

  test("over budget, the least-used skills lose their descriptions first, keeping their order", () => {
    const uses = (id: string) => ({ a: 5, b: 0, c: 2 })[id] ?? 0
    const result = budgetListing(entries, { whenToUse: none, uses, options: { ...options, budgetChars: 60 } })
    expect(result.map((item) => [item.id, item.description.length])).toEqual([
      ["a", 40],
      ["b", 0],
      ["c", 20],
    ])
  })

  test("among skills used equally, the longest description goes first", () => {
    const result = budgetListing(entries, { whenToUse: none, uses: zero, options: { ...options, budgetChars: 55 } })
    expect(result.map((item) => item.description.length)).toEqual([0, 30, 20])
  })
})
