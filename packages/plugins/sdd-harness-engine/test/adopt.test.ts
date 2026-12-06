import { afterAll, describe, expect, test } from "bun:test"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { adopt, writeAssessment } from "../src/adopt.js"
import { ConfigError, loadConfig } from "../src/config.js"
import { changes } from "../src/governance.js"
import { configuredModel, initProject } from "../src/scaffold.js"

// Ported from gen-harness's test_adopt (guards and progress) and test_ci_init_cli (init); the adoption itself is
// compared with gen-harness on the d3-adopt scenario (sdd-harness-eval). The project is that scenario's.
const SCENARIO = path.resolve(import.meta.dir, "..", "..", "sdd-harness-eval", "scenarios", "d3-adopt", "project")
const PROFILE = ".harness/stack/python-unittest.yaml"
const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")
const MODEL = "example/model-1"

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
    const result = await adopt(root, { profile: PROFILE, name: "Calculator", model: MODEL })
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
    await adopt(root, { profile: PROFILE, name: "Calculator", model: MODEL })
    mkdirSync(path.join(root, "tests"), { recursive: true })
    writeFileSync(path.join(root, "tests", "test_basic.py"), "import unittest\n\nfrom calc.basic import add\n\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(1, 2), 3)\n")
    const again = await writeAssessment(root, await loadConfig(root), false)
    expect(again.findings.map((item) => item.id)).not.toContain("tests")
    expect(again.written).toEqual(["00_adoption/output/ASSESSMENT.md"])
  })

  test("a folder without git needs an explicit go-ahead", async () => {
    const root = existing(false)
    expect(adopt(root, { profile: PROFILE, name: "Calculator", model: MODEL })).rejects.toThrow("is not a git repository")
    await adopt(root, { profile: PROFILE, name: "Calculator", initGit: true, model: MODEL })
    expect(git(root, "log", "--format=%s").split("\n").at(-1)).toBe("Project as it was before the harness")
  })

  test("uncommitted changes and an adopted project are refused", async () => {
    const root = existing()
    writeFileSync(path.join(root, "notes.txt"), "work in progress\n")
    expect(adopt(root, { profile: PROFILE, name: "Calculator", model: MODEL })).rejects.toThrow("the project has uncommitted changes")
    await adopt(root, { profile: PROFILE, name: "Calculator", allowDirty: true, model: MODEL })
    expect(adopt(root, { profile: PROFILE, name: "Calculator", model: MODEL })).rejects.toThrow(ConfigError)
  })

  test("existing files of the project are never overwritten", async () => {
    const root = existing()
    mkdirSync(path.join(root, "_reference"))
    writeFileSync(path.join(root, "_reference", "rules.md"), "our own rules\n")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "own rules")
    await adopt(root, { profile: PROFILE, name: "Calculator", model: MODEL })
    expect(readFileSync(path.join(root, "_reference", "rules.md"), "utf8")).toBe("our own rules\n")
  })
})

describe("the model of a new project", () => {
  test("is never a default: without one, init and adopt refuse before they change anything", async () => {
    const root = existing(false)
    expect(initProject(root, PROFILE, "Demo")).rejects.toThrow("no model: pass --model <provider>/<model>")
    expect(adopt(root, { profile: PROFILE, name: "Calculator", initGit: true })).rejects.toThrow("no model")
    expect(existsSync(path.join(root, ".git"))).toBe(false)
    expect(existsSync(path.join(root, ".harness", "project.yaml"))).toBe(false)
  })

  test("is the one OpenCode is configured with when none is given, as `opencode debug config` reports it", () => {
    const root = existing()
    // A stand-in for OpenCode: the configuration sources, the later one setting the model.
    const bin = path.join(root, "bin")
    mkdirSync(bin)
    const sources = JSON.stringify([
      { type: "document", path: "/global/opencode.json", info: { model: "example/global-model" } },
      { type: "document", path: "/project/opencode.json", info: { model: "example/project-model" } },
    ])
    writeFileSync(path.join(bin, "opencode"), `#!/bin/sh\n[ "$1 $2" = "debug config" ] && printf '%s' '${sources}'\n`)
    chmodSync(path.join(bin, "opencode"), 0o755)
    const env = { ...process.env, HOME: root, PATH: `${bin}:${process.env.PATH}` }
    const init = Bun.spawnSync(["bun", CLI, "init", "--profile", PROFILE, "--name", "Demo"], { cwd: root, env })
    expect(init.exitCode).toBe(0)
    expect(readFileSync(path.join(root, ".harness", "project.yaml"), "utf8")).toContain('name: "example/project-model"')
    // Nothing configured: init says how to choose one.
    writeFileSync(path.join(bin, "opencode"), `#!/bin/sh\nprintf '[]'\n`)
    const none = Bun.spawnSync(["bun", CLI, "init", "--profile", PROFILE, "--name", "Demo", "--force"], { cwd: existing(), env })
    expect([none.exitCode, none.stderr.toString()]).toEqual([2, expect.stringContaining("`opencode models` lists the ones you can use")])
  })
})

describe("init", () => {
  test("a new project is valid, nothing is overwritten, and the ignore list grows once", async () => {
    const root = existing()
    const written = await initProject(root, PROFILE, "Demo", "demo", false, MODEL)
    expect(written).toEqual(expect.arrayContaining([".harness/project.yaml", "_reference/rules.md", "AGENTS.md", "CONTEXT.md", "03_backlog/backlog.yaml", ".gitignore", ".harness/rules.lock"]))
    expect(readFileSync(path.join(root, ".harness", "project.yaml"), "utf8")).toContain(`name: "${MODEL}"`)
    const validate = Bun.spawnSync(["bun", CLI, "validate"], { cwd: root, env: { ...process.env, HOME: root } })
    expect([validate.exitCode, validate.stdout.toString()]).toEqual([0, expect.stringContaining("backlog OK")])
    writeFileSync(path.join(root, "_reference", "rules.md"), "mine\n")
    await initProject(root, PROFILE, "Demo", "", false, MODEL)
    expect(readFileSync(path.join(root, "_reference", "rules.md"), "utf8")).toBe("mine\n")
    expect(readFileSync(path.join(root, ".gitignore"), "utf8").split(".harness/state/").length - 1).toBe(1)
    for (const folder of ["01_requirements/input", "02_specs/output", "05_verify/output"]) expect(existsSync(path.join(root, folder, ".gitkeep"))).toBe(true)
  })

  test("without OpenCode installed there is no configured model, and init says how to name one", () => {
    const root = existing()
    expect(configuredModel(root, path.join(root, "no-such-opencode"))).toBe("")
    // A PATH with bun and git but no opencode, as on a CI runner.
    const bin = path.join(root, "only-bun")
    mkdirSync(bin)
    for (const tool of ["bun", "git"]) symlinkSync(Bun.which(tool) ?? tool, path.join(bin, tool))
    const init = Bun.spawnSync([process.execPath, CLI, "init", "--profile", PROFILE, "--name", "X"], { cwd: root, env: { ...process.env, PATH: bin } })
    expect([init.exitCode, init.stderr.toString()]).toEqual([2, expect.stringContaining("no model: pass --model <provider>/<model>")])
  })

  test("an unknown profile and a missing name are refused on the command line", () => {
    const root = existing()
    const unknown = Bun.spawnSync(["bun", CLI, "init", "--profile", "nope", "--name", "X"], { cwd: root })
    expect([unknown.exitCode, unknown.stderr.toString()]).toEqual([2, expect.stringContaining("unknown profile")])
    expect(Bun.spawnSync(["bun", CLI, "adopt", ".", "--profile", PROFILE], { cwd: root }).exitCode).toBe(2)
  })
})

describe("preflight asks OpenCode for every model the project names", () => {
  test("a model OpenCode lists passes; one it does not stops the run before it starts", async () => {
    const root = existing()
    await initProject(root, PROFILE, "Demo", "", false, MODEL)
    const bin = path.join(root, "bin")
    mkdirSync(bin)
    const listed = (models: string[]) =>
      writeFileSync(path.join(bin, "opencode"), `#!/bin/sh\ncase "$1" in\n  models) printf '${models.join("\\n")}\\n' ;;\n  *) echo "opencode 9.9.9" ;;\nesac\n`)
    listed(["example/other", MODEL])
    chmodSync(path.join(bin, "opencode"), 0o755)
    // The check asks again for providers that load late; here it need not wait.
    writeFileSync(path.join(bin, "sleep"), "#!/bin/sh\nexit 0\n")
    chmodSync(path.join(bin, "sleep"), 0o755)
    const env = { ...process.env, HOME: root, PATH: `${bin}:${process.env.PATH}` }
    const preflight = () => Bun.spawnSync(["bun", CLI, "preflight"], { cwd: root, env }).stdout.toString()
    expect(preflight()).toContain(`[ok ] opencode CLI installed and has the model ${MODEL} (opencode models)`)
    listed(["example/other"])
    expect(preflight()).toContain(`[FAIL] opencode CLI installed and has the model ${MODEL} (opencode models)\n       ${MODEL} is not in the list of opencode models: check the name and the provider's credentials`)
  }, 60_000)
})
