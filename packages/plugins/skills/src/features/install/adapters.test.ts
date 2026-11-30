import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { fileSystemPorts } from "./adapters.js"

const root = mkdtempSync(path.join(tmpdir(), "skills-install-test-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const ports = fileSystemPorts({ fetch: () => Effect.die("no network"), maxFileBytes: 1_000, cloneTimeoutMs: 30_000 })
const write = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

describe("fileSystemPorts", () => {
  test("finds one skill in a skill folder, and the skill folders a repository keeps", async () => {
    write(path.join(root, "single/SKILL.md"), "x")
    write(path.join(root, "repo/skills/deploy/SKILL.md"), "x")
    write(path.join(root, "repo/.claude/skills/lint/SKILL.md"), "x")
    write(path.join(root, "repo/.claude/skills/deploy/SKILL.md"), "shadowed")
    write(path.join(root, "repo/docs/README.md"), "not a skill")
    expect(await Effect.runPromise(ports.fromFolder(path.join(root, "single")))).toEqual([
      { name: "single", folder: path.join(root, "single") },
    ])
    expect(await Effect.runPromise(ports.fromFolder(path.join(root, "repo")))).toEqual([
      { name: "deploy", folder: path.join(root, "repo/skills/deploy") },
      { name: "lint", folder: path.join(root, "repo/.claude/skills/lint") },
    ])
  })

  test("places a skill, replacing the old copy as a whole and leaving .git out", async () => {
    write(path.join(root, "v1/SKILL.md"), "one")
    write(path.join(root, "v1/old.txt"), "old")
    write(path.join(root, "v2/SKILL.md"), "two")
    write(path.join(root, "v2/.git/HEAD"), "ref")
    const target = path.join(root, "installed/deploy")
    await Effect.runPromise(ports.place(target, { name: "deploy", folder: path.join(root, "v1") }))
    await Effect.runPromise(ports.place(target, { name: "deploy", folder: path.join(root, "v2") }))
    expect(readFileSync(path.join(target, "SKILL.md"), "utf8")).toBe("two")
    expect(existsSync(path.join(target, "old.txt"))).toBe(false)
    expect(existsSync(path.join(target, ".git"))).toBe(false)
  })

  // Real git: one repository with one commit, cloned and removed again.
  test("clones a repository for as long as it is used", async () => {
    const repo = path.join(root, "origin")
    write(path.join(repo, "skills/deploy/SKILL.md"), "x")
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
        cwd: repo,
      })
    git("init", "-q")
    git("add", ".")
    git("commit", "-q", "-m", "skills")
    const seen: string[] = []
    const skills = await Effect.runPromise(
      ports.withClone(repo, (folder) => {
        seen.push(folder)
        return ports.fromFolder(folder)
      }),
    )
    expect(skills.map((skill) => skill.name)).toEqual(["deploy"])
    expect(existsSync(seen[0])).toBe(false)
  })
})
