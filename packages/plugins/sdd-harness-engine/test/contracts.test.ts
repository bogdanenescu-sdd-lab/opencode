import { describe, expect, test } from "bun:test"
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { load } from "../src/backlog.js"
import { loadConfig } from "../src/config.js"
import { ContextBuilder, ContextTooLarge, ENGINE_CONTRACTS, render, TemplateError } from "../src/context.js"

const FIXTURE = path.join(import.meta.dir, "fixtures", "contracts")
const MODES = ["implement", "fix", "diagnose", "split", "test-first"]
const EXTRAS = {
  verify: "- `python3 -m unittest`",
  failure: "Gate `tests` failed: 1 test failed",
  history: "attempt 1 (implement): tests - 1 failed",
}

async function golden(root = path.join(FIXTURE, "project")) {
  const cfg = await loadConfig(root)
  const task = (await load(root, cfg))["DEM-01"]
  if (!task) throw new Error("no DEM-01 in the golden project")
  return { root, cfg, task, builder: new ContextBuilder(root, cfg) }
}

// The golden files were rendered by gen-harness 1.14.2 (script/record-contract-baseline.py) and equal its own.
describe("golden contracts", () => {
  test.each(MODES)("%s: byte-identical to gen-harness's", async (mode) => {
    const { builder, task } = await golden()
    expect(builder.build(mode, task, EXTRAS)).toBe(await Bun.file(path.join(FIXTURE, "golden", `${mode}.md`)).text())
  })

  test("identity: byte-identical to gen-harness's", async () => {
    const { builder } = await golden()
    expect(builder.identity()).toBe(await Bun.file(path.join(FIXTURE, "golden", "identity.md")).text())
  })

  test("contracts name no model, vendor or tool", async () => {
    const { builder, task } = await golden()
    const banned = /claude|anthropic|openai|gpt|gemini|codex|\bBash\(|\bGlob\b|\bGrep\b/i
    for (const text of [builder.identity(), ...MODES.map((mode) => builder.build(mode, task, EXTRAS))]) expect(text).not.toMatch(banned)
    for (const file of readdirSync(ENGINE_CONTRACTS)) expect(await Bun.file(path.join(ENGINE_CONTRACTS, file)).text()).not.toMatch(/claude|anthropic|codex|openai|opencode|gemini/i)
  })

  test("the spec excerpt is the section, not the whole file", async () => {
    const { builder, task } = await golden()
    const text = builder.build("implement", task, EXTRAS)
    expect(text).toContain("add returns the sum")
    expect(text).not.toContain("not included")
  })
})

// Ported from gen-harness tests/test_core.py (ContextTest).
describe("context", () => {
  test("a project template overrides the engine's", async () => {
    const root = copy()
    write(path.join(root, ".harness", "contracts", "implement.md"), "custom {{task_id}}")
    const { builder, task } = await golden(root)
    expect(builder.build("implement", task, {})).toBe("custom DEM-01")
  })

  test("an unknown placeholder fails loudly, and text inside rules is not expanded again", () => {
    expect(() => render("{{nope}}", {})).toThrow(TemplateError)
    expect(render("{{a}}", { a: "{{b}}" })).toBe("{{b}}")
  })

  test("a contract over budget drops optional parts first, then is refused", async () => {
    const { builder, task } = await golden()
    const tight = new ContextBuilder(builder.root, { ...builder.cfg, context: { max_prompt_tokens: 1500, tree_max_entries: 80, ignored_dirs: [] } })
    expect(() => tight.build("fix", task, { history: "x".repeat(3000) })).not.toThrow()
    expect(tight.build("fix", task, { history: "x".repeat(3000) })).toContain("(omitted to fit the context budget)")
    const tiny = new ContextBuilder(builder.root, { ...builder.cfg, context: { max_prompt_tokens: 100, tree_max_entries: 80, ignored_dirs: [] } })
    expect(() => tiny.build("implement", task, {})).toThrow(ContextTooLarge)
  })

  test("every contract of every ladder step renders, or is reported before a run", async () => {
    const { builder, task, cfg } = await golden()
    const ladders = cfg.ladder as Record<string, { mode: string }[]>
    expect(builder.checkAll([task], ladders)).toEqual([])
    const bad = new ContextBuilder(builder.root, { ...builder.cfg, context: { max_prompt_tokens: 100, tree_max_entries: 80, ignored_dirs: [] } })
    expect(bad.checkAll([task], ladders).length).toBeGreaterThan(0)
  })

  test("a spec reference that leaves the project is never read", async () => {
    const { builder } = await golden()
    expect(() => builder.specText(["../../../etc/hosts"])).toThrow("leaves the project")
  })
})

function copy() {
  const root = mkdtempSync(path.join(tmpdir(), "sdd-contracts-"))
  cpSync(path.join(FIXTURE, "project"), root, { recursive: true })
  // The stored project names its profile relative to the fixtures folder; a copy elsewhere names it absolutely.
  const file = path.join(root, ".harness", "project.yaml")
  const text = readFileSync(file, "utf8")
  writeFileSync(file, text.replace("../../config/_profiles/", `${path.join(import.meta.dir, "fixtures", "config", "_profiles")}/`))
  return root
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}
