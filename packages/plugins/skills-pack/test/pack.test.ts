import { describe, expect, test } from "bun:test"
import { Skill } from "@opencode/plugin/effect"
import { Schema } from "effect"
import { readdirSync } from "node:fs"
import path from "node:path"
import { packSkills } from "../src/catalog.js"
import { registerSkills } from "../src/register.js"

type Editor = Parameters<typeof registerSkills>[0]
type Added = Parameters<Editor["add"]>[0]
const toInfo = Schema.decodeUnknownSync(Skill.Info)

/** An editor that keeps skills in a map, the way OpenCode's does. */
function editor(existing: ReadonlyArray<string> = []) {
  const skills = new Map<string, Added>()
  for (const id of existing) skills.set(id, toInfo({ id, name: id, path: `/user/${id}/SKILL.md`, content: "user" }))
  const value: Editor = {
    list: () => [...skills.values()],
    get: (id) => skills.get(id),
    add: (skill) => void skills.set(skill.id, skill),
    update: () => undefined,
    remove: (id) => void skills.delete(id),
  }
  return { value, skills }
}

describe("the pack's skills", () => {
  test("every skill file is registered, and every registered skill has a file", () => {
    const files = readdirSync(path.join(import.meta.dir, "../src/skills")).map((file) => file.replace(/\.md$/, ""))
    expect(packSkills.map((skill) => skill.id).toSorted()).toEqual(files.toSorted())
  })

  test("no ID is one of the terminal UI's own commands, so every skill gets its /command", () => {
    const tui = ["debug", "status", "skills", "diff", "help", "review", "init"]
    for (const skill of packSkills) expect(tui).not.toContain(skill.id)
  })

  test("IDs are unique and safe as skill folder names", () => {
    const ids = packSkills.map((skill) => skill.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/)
  })

  test("each description says when to use the skill and stays short", () => {
    for (const skill of packSkills) {
      expect(skill.description).toContain("Use when")
      expect(skill.description.length).toBeLessThanOrEqual(400)
    }
  })

  test("each body starts with a heading and has real content", () => {
    for (const skill of packSkills) {
      expect(skill.content.startsWith(`# ${skill.name}\n`)).toBe(true)
      expect(skill.content.length).toBeGreaterThan(800)
    }
  })
})

describe("registerSkills", () => {
  test("adds every skill as a virtual skill with its description and body", () => {
    const e = editor()
    registerSkills(e.value, packSkills, new Set())
    expect([...e.skills.keys()]).toEqual(packSkills.map((skill) => skill.id))
    expect(e.skills.get("debug-issue")).toMatchObject({
      name: "Debug Issue",
      path: "skill://debug-issue/SKILL.md",
      description: packSkills.find((skill) => skill.id === "debug-issue")?.description,
    })
  })

  test("leaves out excluded skills", () => {
    const e = editor()
    registerSkills(e.value, packSkills, new Set(["refactor", "verify"]))
    expect(e.skills.has("refactor")).toBe(false)
    expect(e.skills.has("verify")).toBe(false)
    expect(e.skills.has("debug-issue")).toBe(true)
  })

  test("does not replace a skill that already has the ID", () => {
    const e = editor(["code-review"])
    registerSkills(e.value, packSkills, new Set())
    expect(e.skills.get("code-review")?.content).toBe("user")
  })
})
