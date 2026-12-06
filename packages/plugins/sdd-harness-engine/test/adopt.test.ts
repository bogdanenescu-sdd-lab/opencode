import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { adopt, writeAssessment } from "../src/adopt.js"
import { ConfigError, loadConfig } from "../src/config.js"
import { changes } from "../src/governance.js"
import { initProject } from "../src/scaffold.js"

// Ported from gen-harness's test_adopt (guards and progress) and test_ci_init_cli (init); the adoption itself is
// compared with gen-harness on the d3-adopt scenario (sdd-harness-eval). The project is that scenario's.
const SCENARIO = path.resolve(import.meta.dir, "..", "..", "sdd-harness-eval", "scenarios", "d3-adopt", "project")
const PROFILE = ".harness/stack/python-unittest.yaml"
const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]) {
  return Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd }).stdout.toString().trim()
}

/** The scenario's existing project, as a repository with one commit unless `repository` is false. */
function existing(repository = true) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-adopt-")))
  made.push(root)
  cpSync(SCENARIO, root, { recursive: true })
  if (repository) {
    git(root, "init", "-q", "-b", "main")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "the project")
  }
  return root
}

describe("adopt", () => {
  test("the existing code is untouched and everything is one commit, with the rules approved", async () => {
    const root = existing()
    const before = readFileSync(path.join(root, "calc", "basic.py"), "utf8")
    const result = await adopt(root, { profile: PROFILE, name: "Calculator" })
    expect(readFileSync(path.join(root, "calc", "basic.py"), "utf8")).toBe(before)
    expect(git(root, "status", "--porcelain")).toBe("")
    expect(git(root, "log", "--format=%s").split("\n")).toEqual([expect.stringMatching(/^Adopt sdd-harness /), "the project"])
    expect(changes(root, await loadConfig(root))).toEqual([])
    expect(result.findings.map((item) => item.id)).toEqual(["pinned", "slice-imports", "tests", "placeholders", "size", "pipeline", "requirements"])
    const filed = readdirSync(path.join(root, "01_requirements", "input", "technical")).sort()
    expect(filed.map((name) => name.replace(/^\d{8}-\d{6}-/, ""))).toEqual([
      "adoption-2-one-coherent-stack.md",
      "adoption-3-give-every-file-its-place.md",
      "adoption-4-tests-and-architecture-rules.md",
      "adoption-5-code-hygiene.md",
      "adoption-6-delivery.md",
      "adoption-7-describe-the-application.md",
    ])
  })

  test("assess measures progress: a finding that is fixed is gone", async () => {
    const root = existing()
    await adopt(root, { profile: PROFILE, name: "Calculator" })
    mkdirSync(path.join(root, "tests"), { recursive: true })
    writeFileSync(path.join(root, "tests", "test_basic.py"), "import unittest\n\nfrom calc.basic import add\n\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(1, 2), 3)\n")
    const again = await writeAssessment(root, await loadConfig(root), false)
    expect(again.findings.map((item) => item.id)).not.toContain("tests")
    expect(again.written).toEqual(["00_adoption/output/ASSESSMENT.md"])
  })

  test("a folder without git needs an explicit go-ahead", async () => {
    const root = existing(false)
    expect(adopt(root, { profile: PROFILE, name: "Calculator" })).rejects.toThrow("is not a git repository")
    await adopt(root, { profile: PROFILE, name: "Calculator", initGit: true })
    expect(git(root, "log", "--format=%s").split("\n").at(-1)).toBe("Project as it was before the harness")
  })

  test("uncommitted changes and an adopted project are refused", async () => {
    const root = existing()
    writeFileSync(path.join(root, "notes.txt"), "work in progress\n")
    expect(adopt(root, { profile: PROFILE, name: "Calculator" })).rejects.toThrow("the project has uncommitted changes")
    await adopt(root, { profile: PROFILE, name: "Calculator", allowDirty: true })
    expect(adopt(root, { profile: PROFILE, name: "Calculator" })).rejects.toThrow(ConfigError)
  })

  test("existing files of the project are never overwritten", async () => {
    const root = existing()
    mkdirSync(path.join(root, "_reference"))
    writeFileSync(path.join(root, "_reference", "rules.md"), "our own rules\n")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "own rules")
    await adopt(root, { profile: PROFILE, name: "Calculator" })
    expect(readFileSync(path.join(root, "_reference", "rules.md"), "utf8")).toBe("our own rules\n")
  })
})

describe("init", () => {
  test("a new project is valid, nothing is overwritten, and the ignore list grows once", async () => {
    const root = existing()
    const written = await initProject(root, PROFILE, "Demo", "demo")
    expect(written).toEqual(expect.arrayContaining([".harness/project.yaml", "_reference/rules.md", "AGENTS.md", "CONTEXT.md", "03_backlog/backlog.yaml", ".gitignore", ".harness/rules.lock"]))
    expect(readFileSync(path.join(root, ".harness", "project.yaml"), "utf8")).toContain('name: "anthropic/claude-sonnet-5-5"')
    const validate = Bun.spawnSync(["bun", CLI, "validate"], { cwd: root, env: { ...process.env, HOME: root } })
    expect([validate.exitCode, validate.stdout.toString()]).toEqual([0, expect.stringContaining("backlog OK")])
    writeFileSync(path.join(root, "_reference", "rules.md"), "mine\n")
    await initProject(root, PROFILE, "Demo")
    expect(readFileSync(path.join(root, "_reference", "rules.md"), "utf8")).toBe("mine\n")
    expect(readFileSync(path.join(root, ".gitignore"), "utf8").split(".harness/state/").length - 1).toBe(1)
    for (const folder of ["01_requirements/input", "02_specs/output", "05_verify/output"]) expect(existsSync(path.join(root, folder, ".gitkeep"))).toBe(true)
  })

  test("an unknown profile and a missing name are refused on the command line", () => {
    const root = existing()
    const unknown = Bun.spawnSync(["bun", CLI, "init", "--profile", "nope", "--name", "X"], { cwd: root })
    expect([unknown.exitCode, unknown.stderr.toString()]).toEqual([2, expect.stringContaining("unknown profile")])
    expect(Bun.spawnSync(["bun", CLI, "adopt", ".", "--profile", PROFILE], { cwd: root }).exitCode).toBe(2)
  })
})
