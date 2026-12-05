import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { BacklogError, load, topoOrder, validate } from "../src/backlog.js"
import { loadConfig } from "../src/config.js"
import { baseDir, matches, staticRoot } from "../src/glob.js"
import { overlayChildren, validateProposal } from "../src/splitting.js"

const FIXTURES = path.join(import.meta.dir, "fixtures", "backlog")
const PROFILES = path.join(import.meta.dir, "fixtures", "config", "_profiles")

// Expected results recorded from gen-harness 1.14.2 by script/record-backlog-baseline.py.
describe("parity with gen-harness 1.14.2", () => {
  test.each(readdirSync(FIXTURES).filter((name) => !name.startsWith("_")))(
    "%s: the same tasks, order and problems",
    async (name) => {
      const root = path.join(FIXTURES, name)
      const cfg = await loadConfig(root)
      const tasks = await load(root, cfg)
      const expected = await Bun.file(path.join(root, "expected.json")).json()
      expect(JSON.parse(JSON.stringify(tasks))).toEqual(expected.tasks)
      expect(order(tasks)).toEqual(expected.order)
      expect(await validate(root, tasks, cfg)).toEqual(expected.problems)
    },
  )

  test.each(readdirSync(path.join(FIXTURES, "_invalid")))("%s: refused with the same message", async (name) => {
    const root = path.join(FIXTURES, "_invalid", name)
    const error = await load(root, await loadConfig(root)).then(
      () => undefined,
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(BacklogError)
    expect((error as Error).message).toBe((await Bun.file(path.join(root, "expected-error.txt")).text()).trimEnd())
  })
})

// Ported from gen-harness tests/test_core.py (BacklogTest, GlobTest).
describe("backlog", () => {
  const TASK = "tasks:\n  - id: ABC-01\n    title: t\n    phase: 1\n    goal: g\n    acceptance: [a]\n    paths: [src/**]\n    tests: test_x.py\n"

  test("a valid task takes the profile's kind defaults", async () => {
    const { root, cfg, tasks } = await project(TASK)
    expect(tasks["ABC-01"]?.gates).toEqual(["scope", "locked", "nostub", "size", "secrets", "pinned", "hastests", "tests"])
    expect(await validate(root, tasks, cfg)).toEqual([])
  })

  test("ids follow the configured pattern, nested children included", async () => {
    const nested = await project(TASK.replace("ABC-01", "ABC-01.2.3"))
    expect(await validate(nested.root, nested.tasks, nested.cfg)).toEqual([])
    const wrong = await project(TASK.replace("ABC-01", "abc_1"))
    expect((await validate(wrong.root, wrong.tasks, wrong.cfg)).some((problem) => problem.includes("does not match"))).toBe(true)
  })

  test("business fields must be declared, then live in extra", async () => {
    const body = `${TASK}    owner: legal\n`
    await expect(project(body)).rejects.toThrow("unknown fields")
    const { tasks } = await project(body, "backlog_rules: {extra_fields: [owner]}\n")
    expect(tasks["ABC-01"]?.extra).toEqual({ owner: "legal" })
  })

  test("a spec anchor must exist", async () => {
    const { root, cfg, tasks } = await project(`${TASK}    spec: [specs/a.md#top]\n`)
    write(path.join(root, "specs", "a.md"), "# Title {#other}\n")
    expect((await validate(root, tasks, cfg)).some((problem) => problem.includes("anchor {#top}"))).toBe(true)
    write(path.join(root, "specs", "a.md"), "# Title {#top}\nbody\n")
    expect(await validate(root, tasks, cfg)).toEqual([])
  })

  test("globs: ** spans folders, the literal prefix is the base folder", () => {
    expect(matches("a/b/c.py", ["a/**/*.py"])).toBe(true)
    expect(matches("a/c.py", ["a/**/*.py"])).toBe(true)
    expect(matches("b/c.py", ["a/**/*.py"])).toBe(false)
    expect(matches("./src/x.ts", ["src/*.ts"])).toBe(true)
    expect(baseDir("src/x/**")).toBe("src/x")
    expect(baseDir("src/x/file.py")).toBe("src/x")
    expect(staticRoot("app/src/test/java/x/**")).toBe("app/src/test/java/x")
    expect(staticRoot("**/x")).toBe("")
  })
})

// Ported from gen-harness tests/test_task_floor.py (ASplitKeepsTheNumberOfTests).
describe("a split keeps the number of tests", () => {
  const BACKLOG =
    'tasks:\n  - {id: CAL-01, title: add, phase: 1, goal: add, acceptance: [sums, errors, rounding], paths: ["pkg/**", "tests/**"], tests: "test_calc*.py", min_tests: 8}\n'
  const kid = (index: number, fields: Record<string, unknown> = {}) => ({
    id: `CAL-01.${index}`,
    goal: "g",
    acceptance: ["a"],
    paths: ["pkg/a.py", "tests/test_calc_a.py"],
    covers: index === 1 ? [1, 2, 3] : [],
    ...fields,
  })
  const propose = async (kids: Record<string, unknown>[], backlog = BACKLOG) => {
    const { cfg, tasks } = await project(backlog)
    const parent = tasks["CAL-01"]
    if (!parent) throw new Error("no parent task")
    const file = path.join(mkdtempSync(path.join(tmpdir(), "sdd-split-")), "proposal.yaml")
    writeFileSync(file, Bun.YAML.stringify({ tasks: kids }))
    const problems = await validateProposal(parent, file, cfg)
    return { problems, kids: problems.length > 0 ? [] : await overlayChildren(parent, file) }
  }

  test("subtasks that say nothing share the number and the last reaches it", async () => {
    const two = await propose([kid(1), kid(2)])
    expect(two.problems).toEqual([])
    expect(two.kids.map((item) => item.min_tests)).toEqual([4, 8])
    expect((await propose([kid(1), kid(2), kid(3)])).kids.map((item) => item.min_tests)).toEqual([3, 6, 8])
  })

  test("stated numbers must add up to the task's number", async () => {
    const low = await propose([kid(1, { min_tests: 1 }), kid(2, { min_tests: 1 })])
    expect(low.problems.some((problem) => problem.includes("require 2 test(s) together; the task requires 8"))).toBe(true)
    const enough = await propose([kid(1, { min_tests: 6 }), kid(2, { min_tests: 2 })])
    expect([enough.problems, enough.kids.map((item) => item.min_tests)]).toEqual([[], [6, 8]])
    for (const bad of [0, -3, "many", true, 1.5]) {
      const result = await propose([kid(1, { min_tests: bad }), kid(2)])
      expect(result.problems.some((problem) => problem.includes("whole number of at least 1"))).toBe(true)
    }
  })

  test("a selector of its own does not hide the earlier tests", async () => {
    const own = await propose([kid(1, { tests: "test_calc_a.py" }), kid(2)])
    expect(own.kids.map((item) => [item.tests, item.min_tests])).toEqual([
      ["test_calc_a.py", 4],
      ["test_calc*.py", 8],
    ])
    const mixed = await propose([kid(1, { tests: "test_calc_a.py" }), kid(2, { tests: "test_calc_a.py" }), kid(3, { tests: "test_calc_b.py" })])
    expect(mixed.kids.map((item) => item.min_tests)).toEqual([3, 6, 3])
  })

  test("a task with the default number splits as before", async () => {
    const result = await propose([kid(1), kid(2)], BACKLOG.replace(", min_tests: 8", ""))
    expect([result.problems, result.kids.map((item) => item.min_tests)]).toEqual([[], [1, 1]])
  })
})

test("a cycle is a problem, and the order is topological by phase, priority and position", async () => {
  const { tasks } = await project(
    "tasks:\n  - {id: AB-02, title: b, phase: 1, goal: g, acceptance: [a], paths: [b/**], tests: t.py}\n  - {id: AB-01, title: a, phase: 1, priority: 1, goal: g, acceptance: [a], paths: [a/**], tests: t.py, deps: [AB-02]}\n  - {id: AB-03, title: c, phase: 1, priority: 1, goal: g, acceptance: [a], paths: [c/**], tests: t.py}\n",
  )
  expect(topoOrder(tasks).map((task) => task.id)).toEqual(["AB-03", "AB-02", "AB-01"])
})

function order(tasks: Awaited<ReturnType<typeof load>>) {
  try {
    return topoOrder(tasks).map((task) => task.id)
  } catch {
    return null
  }
}

async function project(backlog: string, extra = "") {
  const root = mkdtempSync(path.join(tmpdir(), "sdd-backlog-"))
  write(
    path.join(root, ".harness", "project.yaml"),
    `profile: ${path.join(PROFILES, "python-unittest.yaml")}\nproject: {name: X}\nmodel: {adapter: opencode, name: local/qwen3.8-27b}\n${extra}`,
  )
  write(path.join(root, "03_backlog", "backlog.yaml"), backlog)
  const cfg = await loadConfig(root)
  return { root, cfg, tasks: await load(root, cfg) }
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}
