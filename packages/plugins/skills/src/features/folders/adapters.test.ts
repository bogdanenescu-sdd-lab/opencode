import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { scanSkillFolder } from "./adapters.js"

const root = mkdtempSync(path.join(tmpdir(), "skills-scan-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe("scanSkillFolder", () => {
  test("finds skill folders and single-file skills, and nothing deeper", async () => {
    mkdirSync(path.join(root, "deploy/scripts"), { recursive: true })
    writeFileSync(path.join(root, "deploy/SKILL.md"), "x")
    writeFileSync(path.join(root, "deploy/scripts/notes.md"), "x")
    writeFileSync(path.join(root, "lint.md"), "x")
    expect(await Effect.runPromise(scanSkillFolder(root))).toEqual([
      path.join(root, "deploy/SKILL.md"),
      path.join(root, "lint.md"),
    ])
  })

  test("a folder that doesn't exist has no skills", async () => {
    expect(await Effect.runPromise(scanSkillFolder(path.join(root, "missing")))).toEqual([])
  })
})
