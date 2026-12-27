import { describe, expect, test } from "bun:test"
import { Skill } from "@opencode/plugin/effect"
import { Schema } from "effect"
import { readdirSync } from "node:fs"
import path from "node:path"
// The skills plugin turns these skills into commands; its own parser and argument filling are the contract.
import { parseSkill } from "../../skills/src/features/catalog/domain.js"
import { expandArguments } from "../../skills/src/features/commands/domain.js"
import { redSkills, renamed } from "../src/catalog.js"
import { parentOf, registerSkills, selectSkills } from "../src/register.js"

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

const spec = (id: string) => {
  const skill = redSkills.find((item) => item.id === id)
  if (skill === undefined) throw new Error(`no skill ${id}`)
  return parseSkill({ id, path: `skill://${id}/SKILL.md`, text: skill.content })
}
const expand = (body: string, raw: string) =>
  expandArguments(body, { raw, names: [], skillDirectory: "/s", projectDirectory: "/p", sessionID: "ses" })

const listed = redSkills.filter((skill) => skill.autoinvoke)
const sections = redSkills.filter((skill) => !skill.autoinvoke && skill.id !== "red")

describe("the converted skills", () => {
  test("every skill file is in the catalog, and every catalog entry has a file", () => {
    const dir = path.join(import.meta.dir, "../src/skills")
    const files = readdirSync(dir, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith(".md"))
      .map((file) => file.slice(0, -3).split(path.sep).join(":"))
      .map((name) => (name === "overview" ? "red" : `red:${name}`))
    expect(redSkills.map((skill) => skill.id).toSorted()).toEqual(files.toSorted())
  })

  test("names are unique and follow red:<area>:<topic>[:<section>[:<part>]]", () => {
    const ids = redSkills.map((skill) => skill.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const skill of redSkills.filter((item) => item.id !== "red")) {
      expect(skill.id).toMatch(/^red(:[a-z0-9][a-z0-9-]*){2,4}$/)
      expect(skill.id.split(":")[1]).toBe(skill.category)
    }
    expect(listed.length).toBe(79)
  })

  // The skills plugin trims the model's skill list to 8,000 characters of descriptions by default; skills-pack and
  // OpenCode's own skills need about 2,500 of them.
  test("the descriptions the model sees fit in the skill list's budget", () => {
    const total = listed.reduce((sum, skill) => sum + skill.description.length, 0)
    expect(total).toBeLessThanOrEqual(5_500)
    for (const skill of listed) expect(skill.description.length).toBeGreaterThan(10)
  })

  test("no section is larger than a model with a 32k context can load", () => {
    for (const skill of sections) expect(skill.content.length).toBeLessThanOrEqual(85_000)
    for (const skill of listed) expect(skill.content.length).toBeLessThanOrEqual(100_000)
  })

  test("nothing is addressed to Claude", () => {
    for (const skill of redSkills) {
      expect(skill.content).not.toContain("Instructions for Claude")
      expect(skill.content).not.toMatch(/^# SKILL:/m)
      expect(skill.content).not.toMatch(/^- \*\*Skill Name\*\*/m)
    }
  })

  test("every skill has a syntax hint, its title and the scope reminder", () => {
    for (const skill of redSkills) {
      const parsed = spec(skill.id)
      expect(parsed.argumentHint).toBeString()
      expect(parsed.body.startsWith(`# ${skill.name}\n\n> Use this only on systems you own`)).toBe(true)
      expect(parsed.body).toContain(`> Command: \`/${skill.id} ${parsed.argumentHint}\``)
    }
  })

  test("every course's index lists each of its sections", () => {
    for (const section of sections) {
      const course = redSkills.find((skill) => skill.id === parentOf(section.id))
      expect(course?.autoinvoke).toBe(true)
      expect(course?.content).toContain(`\`/${section.id}\``)
    }
  })

  test("the overview lists every command", () => {
    const overview = redSkills.find((skill) => skill.id === "red")
    for (const skill of redSkills.filter((item) => item.id !== "red"))
      expect(overview?.content).toContain(`\`/${skill.id}\``)
  })

  test("running a command puts the input after the command line and leaves the skill's examples unchanged", () => {
    for (const skill of redSkills) {
      const parsed = spec(skill.id)
      const expanded = expand(parsed.body, "https://app.test/x?id=1 id")
      expect(expanded).toContain("Input: https://app.test/x?id=1 id\n")
      // Only the one placeholder changes: everything else, such as `$1` in a shell example, comes out as written.
      const unescaped = parsed.body.replace("Input: $ARGUMENTS", "Input: https://app.test/x?id=1 id")
      expect(expanded).toBe(
        unescaped
          .replace(/\\\\\$/g, "\u0000")
          .replace(/\\\$/g, "$")
          .replace(/\u0000/g, "\\$"),
      )
      expect(expanded).not.toContain("ARGUMENTS:")
    }
    expect(expand(spec("red:radio:ble").body, "")).toContain("awk '{print $5}'")
  })
})

describe("registerSkills", () => {
  test("adds every skill, with sections and the overview out of the model's list", () => {
    const target = editor()
    registerSkills(target.value, redSkills, { exclude: new Set() })
    expect(target.skills.size).toBe(redSkills.length)
    expect(target.skills.get(sections[0].id)?.autoinvoke).toBe(false)
    expect(target.skills.get("red")?.autoinvoke).toBe(false)
    expect(target.skills.get("red:web:sqli")?.autoinvoke).toBeUndefined()
    expect(String(target.skills.get("red:web:sqli")?.path)).toBe("skill://red:web:sqli/SKILL.md")
  })

  test("does not replace a skill with the same ID", () => {
    const target = editor(["red:web:sqli"])
    registerSkills(target.value, redSkills, { exclude: new Set() })
    expect(target.skills.get("red:web:sqli")?.content).toBe("user")
  })

  test("leaving out a course leaves out its sections", () => {
    const selected = selectSkills(redSkills, { exclude: new Set(["red:win:mitigations"]) })
    expect(selected.some((skill) => skill.id.startsWith("red:win:mitigations"))).toBe(false)
    expect(selected.some((skill) => skill.id.startsWith("red:win:boundaries:"))).toBe(true)
  })

  test("areas keep only skills in those areas, and the overview", () => {
    const selected = selectSkills(redSkills, { exclude: new Set(), categories: new Set(["web"]) })
    expect(selected.length).toBe(17)
    for (const skill of selected) expect(["web", "overview"]).toContain(skill.category)
  })

  test("claude-red's IDs map to the new names", () => {
    expect(renamed["offensive-sqli"]).toBe("red:web:sqli")
    expect(Object.keys(renamed).length).toBe(79)
    for (const id of Object.values(renamed)) expect(listed.some((skill) => skill.id === id)).toBe(true)
  })
})
