import { describe, expect, test } from "bun:test"
import { Skill } from "@opencode/plugin/effect"
import { Schema } from "effect"
import { readdirSync } from "node:fs"
import path from "node:path"
import { redSkills } from "../src/catalog.js"
import { registerSkills, selectSkills } from "../src/register.js"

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

const listed = redSkills.filter((skill) => skill.autoinvoke)
const parts = redSkills.filter((skill) => !skill.autoinvoke)

describe("the converted skills", () => {
  test("every skill file is in the catalog, and every catalog entry has a file", () => {
    const files = readdirSync(path.join(import.meta.dir, "../src/skills")).map((file) => file.replace(/\.md$/, ""))
    expect(redSkills.map((skill) => skill.id).toSorted()).toEqual(files.toSorted())
  })

  test("IDs are unique and safe as command names", () => {
    const ids = redSkills.map((skill) => skill.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/)
  })

  // The skills plugin trims the model's skill list to 8,000 characters of descriptions by default; skills-pack and
  // OpenCode's own skills need about 2,500 of them.
  test("the descriptions the model sees fit in the skill list's budget", () => {
    const total = listed.reduce((sum, skill) => sum + skill.description.length, 0)
    expect(total).toBeLessThanOrEqual(5_500)
    for (const skill of listed) expect(skill.description.length).toBeGreaterThan(10)
  })

  test("no part is larger than a model with a 32k context can load", () => {
    for (const skill of parts) expect(skill.content.length).toBeLessThanOrEqual(62_000)
    for (const skill of listed) expect(skill.content.length).toBeLessThanOrEqual(100_000)
  })

  test("nothing is addressed to Claude", () => {
    for (const skill of redSkills) {
      expect(skill.content).not.toContain("Instructions for Claude")
      expect(skill.content).not.toMatch(/^# SKILL:/m)
      expect(skill.content).not.toMatch(/^- \*\*Skill Name\*\*/m)
    }
  })

  test("every skill starts with its title and the scope reminder", () => {
    for (const skill of redSkills) {
      expect(skill.content.startsWith(`# ${skill.name}\n\n> Use this only on systems you own`)).toBe(true)
    }
  })

  test("every split skill's index names each of its parts", () => {
    for (const part of parts) {
      const parent = redSkills.find((skill) => skill.id === part.id.replace(/-part-\d+$/, ""))
      expect(parent?.autoinvoke).toBe(true)
      expect(parent?.content).toContain(`\`${part.id}\``)
    }
  })
})

describe("registerSkills", () => {
  test("adds every skill, with its parts out of the model's list", () => {
    const target = editor()
    registerSkills(target.value, redSkills, { exclude: new Set() })
    expect(target.skills.size).toBe(redSkills.length)
    const part = target.skills.get(parts[0].id)
    expect(part?.autoinvoke).toBe(false)
    expect(target.skills.get(listed[0].id)?.autoinvoke).toBeUndefined()
    expect(String(target.skills.get("offensive-sqli")?.path)).toBe("skill://offensive-sqli/SKILL.md")
  })

  test("does not replace a skill with the same ID", () => {
    const target = editor(["offensive-sqli"])
    registerSkills(target.value, redSkills, { exclude: new Set() })
    expect(target.skills.get("offensive-sqli")?.content).toBe("user")
  })

  test("leaving out a split skill leaves out its parts", () => {
    const parent = parts[0].id.replace(/-part-\d+$/, "")
    const selected = selectSkills(redSkills, { exclude: new Set([parent]) })
    expect(selected.some((skill) => skill.id.startsWith(parent))).toBe(false)
    expect(selected.length).toBeLessThan(redSkills.length)
  })

  test("categories keep only skills in those categories", () => {
    const selected = selectSkills(redSkills, { exclude: new Set(), categories: new Set(["web"]) })
    expect(selected.length).toBeGreaterThan(0)
    for (const skill of selected) expect(skill.category).toBe("web")
  })
})
