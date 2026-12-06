import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { listProfiles, loadConfig, STACKS_DIR } from "../src/config.js"
import { initProject } from "../src/scaffold.js"

// The stack packages (HX-12): gen-harness's `generic` and `python-unittest` profiles as `sdd-stack-*` packages next to
// the engine. Ported from gen-harness's test_stack (the profile side; its Quarkus gates come with that stack, ST-*).
const FIXTURES = path.join(import.meta.dir, "fixtures", "config")
const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function temp(prefix: string) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
  made.push(folder)
  return folder
}

function repository() {
  const root = temp("sdd-stack-")
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root })
  return root
}

describe("installed stacks", () => {
  test("generic and python-unittest are installed, and `sdd-harness profiles` lists them", () => {
    expect(listProfiles()).toEqual(expect.arrayContaining(["generic", "python-unittest"]))
    const listed = Bun.spawnSync(["bun", CLI, "profiles"])
    expect(listed.stdout.toString().split("\n")).toEqual(expect.arrayContaining(["generic", "python-unittest"]))
  })

  // The configuration gen-harness 1.14.2 gave the same project files (fixtures/config, recorded with the profile by
  // path), but with the profile named as an installed stack.
  test.each(["generic", "python-unittest"])("%s: the effective configuration of gen-harness's profile", async (name) => {
    const root = temp("sdd-stack-config-")
    cpSync(path.join(FIXTURES, name, ".harness"), path.join(root, ".harness"), { recursive: true })
    const file = path.join(root, ".harness", "project.yaml")
    writeFileSync(file, readFileSync(file, "utf8").replace(/^profile: .*$/m, `profile: ${name}`))
    const cfg = JSON.parse(JSON.stringify(await loadConfig(root)))
    const expected = await Bun.file(path.join(FIXTURES, name, "expected.json")).json()
    // What the packages change on purpose: the profile is named, not a path; the shared pipeline rules are the
    // package's own copy; the commands gen-harness allowed Claude Code (`Bash(...)`) are the worker agent's `shell`.
    expected.profile = name
    expected.scaffold.files["_reference/rules/pipelines.md"] = "rules/pipelines.md"
    if (name === "python-unittest") expected.adapters.opencode.shell = ["python3 -m unittest *", "git status *", "git diff *", "ls *"]
    expect(Object.fromEntries(Object.entries(cfg).filter(([key]) => !key.startsWith("_")))).toEqual(expected)
  })

  test("both packages carry the same pipeline rules", () => {
    const rules = ["generic", "python-unittest"].map((name) =>
      readFileSync(path.join(STACKS_DIR, `sdd-stack-${name}`, "profile", "rules", "pipelines.md"), "utf8"),
    )
    expect(rules[1]).toBe(rules[0])
  })
})

describe("init with an installed stack", () => {
  test("python-unittest: its rules land in the project and the project validates", async () => {
    const root = repository()
    const written = await initProject(root, "python-unittest", "Calculator", "calc")
    expect(written).toEqual(expect.arrayContaining(["_reference/rules.md", "_reference/rules/tests.md", "_reference/rules/pipelines.md"]))
    const own = path.join(STACKS_DIR, "sdd-stack-python-unittest", "profile")
    expect(readFileSync(path.join(root, "_reference", "rules.md"), "utf8")).toBe(readFileSync(path.join(own, "rules.md"), "utf8"))
    expect(readFileSync(path.join(root, ".harness", "project.yaml"), "utf8")).toContain("\nprofile: python-unittest\n")
    expect(readFileSync(path.join(root, ".gitignore"), "utf8")).toContain("__pycache__/")
    const validate = Bun.spawnSync(["bun", CLI, "validate"], { cwd: root, env: { ...process.env, HOME: root } })
    expect([validate.exitCode, validate.stdout.toString()]).toEqual([0, expect.stringContaining("backlog OK")])
  })

  test("generic: the neutral rules and the pipeline rules", async () => {
    const root = repository()
    const written = await initProject(root, "generic", "Demo")
    expect(written).toEqual(expect.arrayContaining(["_reference/rules.md", "_reference/rules/pipelines.md"]))
    expect(existsSync(path.join(root, "_reference", "rules", "tests.md"))).toBe(false)
  })

  test("a new stack package that extends generic works without an engine change", async () => {
    const stacks = temp("sdd-stacks-")
    cpSync(path.join(STACKS_DIR, "sdd-stack-generic"), path.join(stacks, "sdd-stack-generic"), { recursive: true })
    const mine = path.join(stacks, "sdd-stack-mine")
    mkdirSync(path.join(mine, "profile"), { recursive: true })
    writeFileSync(
      path.join(mine, "profile.yaml"),
      "extends: generic\ngates: {commands: {tests: 'make test {tests}'}}\nscaffold:\n  files: {_reference/rules.md: rules.md}\n",
    )
    writeFileSync(path.join(mine, "profile", "rules.md"), "# Rules of mine\n")
    expect(listProfiles(stacks)).toEqual(["generic", "mine"])
    const root = repository()
    await initProject(root, "mine", "Demo", "", false, undefined, stacks)
    // Its own file from its own folder, generic's from generic's.
    expect(readFileSync(path.join(root, "_reference", "rules.md"), "utf8")).toBe("# Rules of mine\n")
    expect(readFileSync(path.join(root, "_reference", "rules", "pipelines.md"), "utf8")).toBe(
      readFileSync(path.join(stacks, "sdd-stack-generic", "profile", "rules", "pipelines.md"), "utf8"),
    )
    const cfg = await loadConfig(root, { stacksDir: stacks })
    expect(cfg).toMatchObject({ gates: { commands: { tests: "make test {tests}" } } })
  })

  test("a stack naming a file it does not have is refused before anything is written", async () => {
    const stacks = temp("sdd-stacks-")
    mkdirSync(path.join(stacks, "sdd-stack-broken"))
    writeFileSync(path.join(stacks, "sdd-stack-broken", "profile.yaml"), "scaffold:\n  files: {_reference/rules.md: rules.md}\n")
    const root = repository()
    await expect(initProject(root, "broken", "Demo", "", false, undefined, stacks)).rejects.toThrow("scaffold file rules.md not found")
    expect(existsSync(path.join(root, ".harness"))).toBe(false)
  })
})
