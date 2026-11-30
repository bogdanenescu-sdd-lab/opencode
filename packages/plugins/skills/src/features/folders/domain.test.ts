import { describe, expect, test } from "bun:test"
import path from "node:path"
import { defaultManagedFolders, matchesPaths, nestedID, nestedRootsFor, skillIDFor } from "./domain.js"

const project = "/repo"

describe("nestedRootsFor", () => {
  test("lists the skill folders of each subfolder from the file's up to the project, nearest first", () => {
    expect(nestedRootsFor("apps/web/src/page.tsx", project).map((item) => [item.prefix, item.root])).toEqual([
      ["apps/web/src", path.join(project, "apps/web/src/.claude/skills")],
      ["apps/web/src", path.join(project, "apps/web/src/.agents/skills")],
      ["apps/web/src", path.join(project, "apps/web/src/.opencode/skills")],
      ["apps/web", path.join(project, "apps/web/.claude/skills")],
      ["apps/web", path.join(project, "apps/web/.agents/skills")],
      ["apps/web", path.join(project, "apps/web/.opencode/skills")],
      ["apps", path.join(project, "apps/.claude/skills")],
      ["apps", path.join(project, "apps/.agents/skills")],
      ["apps", path.join(project, "apps/.opencode/skills")],
    ])
  })

  test("accepts absolute paths, and has nothing for files at the project root or outside it", () => {
    expect(nestedRootsFor("/repo/lib/a.ts", project).map((item) => item.prefix)).toEqual(["lib", "lib", "lib"])
    expect(nestedRootsFor("README.md", project)).toEqual([])
    expect(nestedRootsFor("/elsewhere/a.ts", project)).toEqual([])
    expect(nestedRootsFor("../other/a.ts", project)).toEqual([])
  })
})

describe("skill names", () => {
  test("a nested skill is named after its subfolder, as in Claude Code", () => {
    expect(nestedID("apps/web", "deploy")).toBe("apps/web:deploy")
  })

  test("a skill's ID is its folder's name, or the file's name for a single file", () => {
    expect(skillIDFor("/r/.claude/skills", "/r/.claude/skills/deploy/SKILL.md")).toBe("deploy")
    expect(skillIDFor("/r/.claude/skills", "/r/.claude/skills/lint.md")).toBe("lint")
  })
})

describe("matchesPaths", () => {
  test("matches files relative to the project, given relative or absolute", () => {
    expect(matchesPaths(["src/**/*.ts"], "src/a/b.ts", project)).toBe(true)
    expect(matchesPaths(["src/**/*.ts"], "/repo/src/a.ts", project)).toBe(true)
    expect(matchesPaths(["src/**/*.ts"], "test/a.ts", project)).toBe(false)
    expect(matchesPaths(["**/*.md"], "/elsewhere/a.md", project)).toBe(false)
  })
})

describe("defaultManagedFolders", () => {
  test("is Claude Code's managed folder for the platform", () => {
    expect(defaultManagedFolders("linux")).toEqual(["/etc/claude-code/.claude/skills"])
    expect(defaultManagedFolders("darwin")).toEqual(["/Library/Application Support/ClaudeCode/.claude/skills"])
    expect(defaultManagedFolders("aix")).toEqual([])
  })
})
