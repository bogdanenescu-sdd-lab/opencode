import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { initProject } from "../src/scaffold.js"
import { State } from "../src/state.js"

// `status --json` feeds the project panel in OpenCode's terminal (HX-14). It must say what `status` and
// `status --cost` say, so the panel never disagrees with the command line.

const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")
const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

const BACKLOG = `version: 1
tasks:
  - id: CAL-01
    title: Add
    phase: 1
    kind: implement
    goal: add(a, b)
    acceptance: ["add(1, 2) returns 3"]
    paths: [calc.py, tests/**]
    tests: test_calc.py
    splittable: false
  - id: CAL-02
    title: Subtract
    phase: 1
    kind: implement
    goal: sub(a, b)
    acceptance: ["sub(3, 1) returns 2"]
    paths: [calc.py, tests/**]
    tests: test_calc.py
    deps: [CAL-01]
    splittable: false
  - id: CAL-03
    title: Multiply
    phase: 1
    kind: implement
    goal: mul(a, b)
    acceptance: ["mul(2, 3) returns 6"]
    paths: [calc.py, tests/**]
    tests: test_calc.py
    deps: [CAL-02]
    splittable: false
`

const PATCH = [
  "diff --git a/calc.py b/calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/calc.py\n@@ -0,0 +1,2 @@\n+def add(a, b):\n+    return a + b\n",
  "diff --git a/tests/__init__.py b/tests/__init__.py\nnew file mode 100644\nindex 0000000..e69de29\n",
  "diff --git a/tests/test_calc.py b/tests/test_calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/tests/test_calc.py\n@@ -0,0 +1,8 @@\n+import unittest\n+\n+from calc import add\n+\n+\n+class TestAdd(unittest.TestCase):\n+    def test_add(self):\n+        self.assertEqual(add(1, 2), 3)\n",
].join("")

/** A project whose first task was built by the scripted model, with the token use it reported. */
async function builtProject() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-status-")))
  made.push(root)
  const home = path.join(root, "home")
  const project = path.join(root, "project")
  mkdirSync(home)
  mkdirSync(project)
  const env = { ...process.env, HOME: home }
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: project, env })
  git("init", "-q", "-b", "main")
  git("commit", "-q", "--allow-empty", "-m", "start")
  await initProject(project, "python-unittest", "Calc", "calc", false, "example/model-1")
  writeFileSync(path.join(project, "03_backlog", "backlog.yaml"), BACKLOG)
  const fixtures = path.join(project, ".harness", "fixtures")
  mkdirSync(fixtures, { recursive: true })
  writeFileSync(path.join(fixtures, "CAL-01.patch"), PATCH)
  writeFileSync(path.join(fixtures, "CAL-01.usage.json"), JSON.stringify({ input_tokens: 1200, output_tokens: 340, cache_read_tokens: 50, cost_usd: 0.0123 }))
  git("add", "-A")
  git("commit", "-qm", "project")
  const run = Bun.spawnSync(["bun", CLI, "run", "--dry-run", "--once"], { cwd: project, env })
  if (run.exitCode !== 0) throw new Error(`the run failed:\n${run.stdout}\n${run.stderr}`)
  const cli = (...args: string[]) => Bun.spawnSync(["bun", CLI, ...args], { cwd: project, env }).stdout.toString()
  return { project, cli }
}

describe("status --json", () => {
  test("says what status and status --cost say", async () => {
    const { project, cli } = await builtProject()
    // A planning stage that finished, and a task that is on its second ladder step.
    const state = new State(path.join(project, ".harness", "state"))
    state.set("STAGE-1", { status: "DONE", attempts: 1 })
    state.set("CAL-02", { status: "RUNNING", attempts: 1 })

    const json = JSON.parse(cli("status", "--json"))
    const text = cli("status")
    const cost = cli("status", "--cost")

    // The counts line of `status`, e.g. `DONE=1  PENDING=1  RUNNING=1`.
    const counts = text.split("\n")[0] ?? ""
    expect(Object.entries(json.tasks.counts).map(([key, value]) => `${key}=${value}`).join("  ")).toBe(counts)
    expect(json.tasks.total).toBe(3)
    expect(text).toContain(`next: ${json.next === null ? "-" : `${json.next.id} ${json.next.title}`}`)

    // The `total` row of `status --cost`: attempts, input, output, cache wr, cache rd, cost $.
    const all = cost.split("\n").find((line) => line.startsWith("all "))?.trim().split(/\s+/).slice(1)
    expect(all).toEqual([
      String(json.cost.attempts),
      String(json.cost.input_tokens),
      String(json.cost.output_tokens),
      String(json.cost.cache_write_tokens),
      String(json.cost.cache_read_tokens),
      json.cost.cost_text,
    ])
    expect(json.cost).toMatchObject({ attempts: 1, input_tokens: 1200, output_tokens: 340, cache_read_tokens: 50, cost_usd: 0.0123 })

    expect(json.stages).toEqual([
      { name: "requirements", status: "DONE", attempts: 1 },
      { name: "specs", status: "NOT_STARTED", attempts: 0 },
      { name: "backlog", status: "NOT_STARTED", attempts: 0 },
    ])
    // The running task's step is the ladder step its attempt count points at.
    const ladder = JSON.parse(cli("config", "--json")).ladder
    const steps = ladder.implement ?? ladder.default
    expect(json.running).toEqual([{ id: "CAL-02", title: "Subtract", step: steps[1].mode, attempt: 2, of: steps.length }])
    expect(json.runner).toBeNull()
    const stateDir = path.join(project, ".harness", "state")
    expect(json.files).toEqual([path.join(stateDir, "state.json"), path.join(stateDir, "ledger.jsonl"), path.join(project, "03_backlog", "backlog.yaml")])
  }, 60_000)

  test("before anything ran there is no cost and nothing running", async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-status-")))
    made.push(root)
    const env = { ...process.env, HOME: root }
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root, env })
    await initProject(root, "python-unittest", "Calc", "calc", false, "example/model-1")
    writeFileSync(path.join(root, "03_backlog", "backlog.yaml"), BACKLOG)
    const json = JSON.parse(Bun.spawnSync(["bun", CLI, "status", "--json"], { cwd: root, env }).stdout.toString())
    expect(json).toMatchObject({ tasks: { total: 3, counts: { PENDING: 3 } }, running: [], next: { id: "CAL-01" }, cost: null })
  }, 30_000)
})
