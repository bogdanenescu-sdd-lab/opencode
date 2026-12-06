import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { ConfigError, deepMerge, listProfiles, loadConfig, modelProblem } from "../src/config.js"

const FIXTURES = path.join(import.meta.dir, "fixtures", "config")
const MODEL = "model: {adapter: opencode, name: example/model-1}\n"

// Expected results recorded from gen-harness 1.14.2 by script/record-config-baseline.py.
describe("parity with gen-harness 1.14.2", () => {
  const valid = readdirSync(FIXTURES).filter((name) => !name.startsWith("_"))
  const invalid = readdirSync(path.join(FIXTURES, "_invalid"))

  test.each(valid)("%s: the same effective configuration", async (name) => {
    const root = path.join(FIXTURES, name)
    const cfg = await loadConfig(root)
    const visible = Object.fromEntries(Object.entries(cfg).filter(([key]) => !key.startsWith("_")))
    expect(JSON.parse(JSON.stringify(visible))).toEqual(await Bun.file(path.join(root, "expected.json")).json())
  })

  // What the port accepts on purpose that gen-harness refused (sdd-harness/differences.md).
  const accepted: Record<string, string> = {
    // HX-18: the engine has no rule about model names beyond <provider>/<model>; preflight asks OpenCode for the model.
    "alias-model": "example/latest",
  }

  test.each(Object.keys(accepted))("%s: accepted by the port on purpose", async (name) => {
    const cfg = await loadConfig(path.join(FIXTURES, "_invalid", name))
    expect(section(cfg, "model").name).toBe(accepted[name])
  })

  test.each(invalid.filter((name) => !(name in accepted)))("%s: refused with the same message", async (name) => {
    const root = path.join(FIXTURES, "_invalid", name)
    const error = await loadConfig(root).then(
      () => undefined,
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(ConfigError)
    const message = (error as ConfigError).message.replaceAll(root, "<fixture>")
    expect(message).toBe((await Bun.file(path.join(root, "expected-error.txt")).text()).trimEnd())
  })
})

// Ported from gen-harness tests/test_config.py.
describe("merge", () => {
  test("mappings merge, lists replace and a trailing + appends", () => {
    const base = { a: { x: 1, y: [1] }, l: [1, 2] }
    expect(deepMerge(base, { a: { y: [9] }, "l+": [3] })).toEqual({ a: { x: 1, y: [9] }, l: [1, 2, 3] })
    expect(base.l).toEqual([1, 2])
  })

  // Found while building the web base (ST-0): gen-harness 1.14.2 resolved a `key+` against an empty list while it
  // merged the profiles of an `extends` chain, so a stack's appended list replaced the base's and the defaults.
  test("a + in a profile and in the profile it extends appends both to the defaults", async () => {
    const root = project(`profile: p/stack.yaml\nproject: {name: X}\n${MODEL}`, {
      "p/base.yaml": "sandbox: {env_allow+: [PGHOST]}\npreflight+: [{name: db, cmd: 'true'}]\n",
      "p/stack.yaml": "extends: base.yaml\nsandbox: {env_allow+: [QUARKUS_*]}\npreflight+: [{name: java, cmd: 'true'}]\n",
    })
    const cfg = await loadConfig(root)
    expect(section(cfg, "sandbox").env_allow).toEqual(expect.arrayContaining(["PATH", "HOME", "PGHOST", "QUARKUS_*"]))
    expect((section(cfg, "sandbox").env_allow as string[]).slice(-2)).toEqual(["PGHOST", "QUARKUS_*"])
    expect((cfg.preflight as { name: string }[]).map((item) => item.name)).toEqual(["db", "java"])
  })

  test("in a profile chain, a plain list replaces what the earlier profile appended", async () => {
    const root = project(`profile: p/stack.yaml\nproject: {name: X}\n${MODEL}`, {
      "p/base.yaml": "sandbox: {env_allow+: [PGHOST]}\n",
      "p/stack.yaml": "extends: base.yaml\nsandbox: {env_allow: [PATH]}\n",
    })
    expect(section(await loadConfig(root), "sandbox").env_allow).toEqual(["PATH"])
  })

  test("+ on a value that is not a list is an error", () => {
    expect(() => deepMerge({ a: 1 }, { "a+": [1] })).toThrow(ConfigError)
  })
})

describe("layers", () => {

  test("engine defaults, then the profile, then the project", async () => {
    const root = project(`profile: ${profile("python-unittest")}\nproject: {name: X}\n${MODEL}gates: {max_lines: {py: 10}}\n`)
    const cfg = await loadConfig(root)
    expect(section(cfg, "gates").max_lines).toEqual({ py: 10 })
    expect(Object.keys(section(section(cfg, "gates"), "commands"))).toContain("tests")
    expect(cfg.state_dir).toBe(".harness/state")
  })

  test("a profile by path, extending another", async () => {
    const root = project(`profile: p/child.yaml\nproject: {name: X}\n${MODEL}`, {
      "p/base.yaml": "gates: {commands: {tests: 'echo base'}}\n",
      "p/child.yaml": "extends: base.yaml\ngates: {commands: {lint: 'echo l'}}\n",
    })
    expect(Object.keys(section(section(await loadConfig(root), "gates"), "commands")).sort()).toEqual(["lint", "tests"])
  })

  test("a profile by name is an installed stack package", async () => {
    const stacks = mkdtempSync(path.join(tmpdir(), "sdd-stacks-"))
    write(path.join(stacks, "sdd-stack-tiny", "profile.yaml"), "gates: {commands: {tests: 'echo tiny'}}\n")
    mkdirSync(path.join(stacks, "sdd-harness-engine"))
    expect(listProfiles(stacks)).toEqual(["tiny"])
    const cfg = await loadConfig(project(`profile: tiny\nproject: {name: X}\n${MODEL}`), { stacksDir: stacks })
    expect(section(section(cfg, "gates"), "commands").tests).toBe("echo tiny")
    await expect(loadConfig(project(`profile: other\nproject: {name: X}\n${MODEL}`), { stacksDir: stacks })).rejects.toThrow(
      "unknown profile 'other' (installed: tiny)",
    )
  })

  test("a missing project file says how to start", async () => {
    await expect(loadConfig(mkdtempSync(path.join(tmpdir(), "sdd-empty-")))).rejects.toThrow("sdd-harness init")
  })
})

describe("YAML 1.1 values that changed meaning", () => {
  test("an unquoted yes, no, on or off is refused, with the setting named", async () => {
    const root = project("project: {name: X}\nmodel: {adapter: opencode, name: example/model-1}\nevidence_ledger: yes\n")
    await expect(loadConfig(root)).rejects.toThrow("`evidence_ledger: yes`: write true or false")
  })

  test("a key spelled on is refused", async () => {
    const root = project("project: {name: X, vars: {on: 1}}\nmodel: {adapter: opencode, name: example/model-1}\n")
    await expect(loadConfig(root)).rejects.toThrow("key `project.vars.on`")
  })

  test("a quoted 'yes' is text and is accepted", async () => {
    const root = project("project: {name: X, vars: {answer: 'yes'}}\nmodel: {adapter: opencode, name: example/model-1}\n")
    expect(section(section(await loadConfig(root), "project"), "vars").answer).toBe("yes")
  })
})

describe("model names", () => {
  test("any <provider>/<model> is accepted, as OpenCode lists it; a bare name is not", () => {
    for (const name of ["example/model-1", "example/latest", "local/any-name"]) expect(modelProblem(name)).toBe("")
    expect(modelProblem("")).toBe("a model name is required")
    expect(modelProblem("model-1")).toBe("'model-1' must be written <provider>/<model>, as `opencode models` lists it")
  })

  test("only OpenCode runs the model", async () => {
    const root = project("project: {name: X}\nmodel: {adapter: other-cli, name: example/model-1}\n")
    await expect(loadConfig(root)).rejects.toThrow("`model.adapter` must be opencode or fake (got 'other-cli')")
  })

  test("a project must name its model", async () => {
    await expect(loadConfig(project("project: {name: X}\n"))).rejects.toThrow("`model.name`: a model name is required")
  })
})

function project(text: string, files: Record<string, string> = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "sdd-config-"))
  write(path.join(root, ".harness", "project.yaml"), text)
  for (const [name, body] of Object.entries(files)) write(path.join(root, name), body)
  return root
}

function profile(name: string) {
  return path.join(FIXTURES, "_profiles", `${name}.yaml`)
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

function section(cfg: Record<string, unknown>, key: string) {
  return cfg[key] as Record<string, unknown>
}
