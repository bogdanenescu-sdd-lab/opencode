import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import plugin from "../index.js"
import { ANALYST } from "../src/features/analyst/agent.js"
import { jobFiles } from "../src/features/commands/use-case.js"
import { load, recordingContext, typed } from "./support.js"

// The commands and tools against the real project tool: SDD_PROJECT_CLI points the plugin at a launcher that runs
// this repository's engine, as install-sdd.sh --project's sdd-harness runs the installed one.

const ENGINE = path.resolve(import.meta.dir, "..", "..", "sdd-harness-engine", "src", "cli.ts")
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-project-cmd-")))
const home = path.join(root, "home")
const project = path.join(root, "project")
const marker = `sleep 61.${process.pid % 997}`
let recorded: ReturnType<typeof recordingContext>

function git(...args: string[]) {
  return Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: project, env: { ...process.env, HOME: home } })
}

/** Runs `/<name> <text>` and returns the message it posted. */
async function slash(name: string, text = "") {
  const command = recorded.commands.get(name)
  if (!command) throw new Error(`no command ${name}`)
  const before = recorded.messages.length
  await typed(command, text)
  expect(recorded.messages.length).toBe(before + 1)
  return recorded.messages.at(-1)?.text ?? ""
}

async function tool(name: string, input: Record<string, unknown> = {}) {
  const found = recorded.tools.get(name)
  if (!found) throw new Error(`no tool ${name}`)
  const { Effect } = await import("effect")
  return (await Effect.runPromise(found.execute(input as never, {} as never))).content
}

beforeAll(async () => {
  for (const folder of [home, project]) mkdirSync(folder)
  const launcher = path.join(root, "sdd-harness")
  writeFileSync(launcher, `#!/bin/sh\nHOME='${home}' exec '${process.execPath}' '${ENGINE}' "$@"\n`)
  chmodSync(launcher, 0o755)
  process.env.SDD_PROJECT_CLI = launcher
  git("init", "-q", "-b", "main")
  git("commit", "-q", "--allow-empty", "-m", "start")
  recorded = recordingContext(project)
  await load(plugin, recorded.context)
})

afterAll(() => {
  delete process.env.SDD_PROJECT_CLI
  for (const pid of Bun.spawnSync(["pgrep", "-f", marker]).stdout.toString().split("\n").filter(Boolean)) process.kill(Number(pid), "SIGKILL")
  rmSync(root, { recursive: true, force: true })
})

describe("the commands and tools with the project tool", () => {
  test("/project-init makes the project and adds the analyst agent once", async () => {
    const reply = await slash("project-init", "python-unittest Calc --package calc --model example/model-1")
    expect(reply).toContain("written: .harness/project.yaml")
    expect(reply).toContain("Added the project-analyst agent")
    expect(readFileSync(path.join(project, ".opencode", "agents", "project-analyst.md"), "utf8")).toBe(ANALYST)
    const meta = Bun.YAML.parse(ANALYST.split("---")[1] ?? "") as { mode: string; permissions: { action: string; resource: string; effect: string }[] }
    expect(meta.mode).toBe("all")
    // It writes submissions only, and approves nothing.
    expect(meta.permissions.filter((rule) => rule.effect === "allow" && rule.action === "edit").map((rule) => rule.resource)).toEqual([
      "01_requirements/input/business/*",
      "01_requirements/input/technical/*",
    ])
  })

  test("the tools read: validate and plan", async () => {
    expect(await tool("project_validate")).toContain("backlog OK: 0 tasks")
    expect(await tool("project_status")).toContain("next:")
  })

  test("/project-approve lists the documents, and asks for the person's name before approving", async () => {
    expect(await slash("project-approve")).toBe("no requirement, specification or decision document yet")
    expect(await slash("project-approve", "02_specs/output/orders.md")).toStartWith("Type your name:")
    expect(await slash("project-signoff", "1")).toStartWith("Type your name:")
  })

  test("/project-run starts the build in the background, and /project-stop ends it and its gate", async () => {
    const config = path.join(project, ".harness", "project.yaml")
    writeFileSync(config, `${await Bun.file(config).text()}\ngates:\n  commands:\n    tests: "${marker}"\n`)
    writeFileSync(
      path.join(project, "03_backlog", "backlog.yaml"),
      "version: 1\ntasks:\n  - id: CAL-01\n    title: Add\n    phase: 1\n    kind: implement\n    goal: add(a, b)\n    acceptance: [\"add(1, 2) returns 3\"]\n    paths: [calc.py, tests/**]\n    tests: test_calc.py\n    splittable: false\n",
    )
    mkdirSync(path.join(project, ".harness", "fixtures"), { recursive: true })
    writeFileSync(
      path.join(project, ".harness", "fixtures", "CAL-01.patch"),
      "diff --git a/calc.py b/calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/calc.py\n@@ -0,0 +1,2 @@\n+def add(a, b):\n+    return a + b\ndiff --git a/tests/test_calc.py b/tests/test_calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/tests/test_calc.py\n@@ -0,0 +1 @@\n+import calc\n",
    )
    expect(await slash("project-approve", "rules --by Ana Pop")).toContain("approved by Ana Pop")
    git("add", "-A")
    git("commit", "-qm", "project")

    expect(await slash("project-run", "--bogus")).toStartWith("Unknown option '--bogus'")
    const started = await slash("project-run", "--dry-run --once")
    expect(started).toStartWith("Started the build (sdd-harness run --dry-run --once, process ")
    const pid = Number(readFileSync(jobFiles(project, "run").pid, "utf8"))
    const gate = () => Bun.spawnSync(["pgrep", "-f", marker]).stdout.toString().split("\n").filter(Boolean)
    for (let waited = 0; gate().length === 0 && waited < 60_000; waited += 200) await Bun.sleep(200)
    expect(gate().length).toBeGreaterThan(0)
    expect(await slash("project-run", "--dry-run")).toContain("is running already")

    expect(await slash("project-stop")).toBe(`Stopped (process ${pid}). The task it was working on resumes on the next /project-run.`)
    expect(gate()).toEqual([])
    expect(readFileSync(jobFiles(project, "run").log, "utf8")).toContain("the task resumes on the next run")
    expect(await slash("project-stop")).toBe("Nothing is running in this project.")
  }, 120_000)

  test("/project-doctor reports each part", async () => {
    const report = await slash("project-doctor")
    for (const title of ["## Project tool", "## Stacks", "## Environment", "## Rules", "## Project", "## Build"]) expect(report).toContain(title)
    expect(report).toContain("python-unittest")
  }, 120_000)

  test("/project-ui starts the dashboard once, says where it is, and stops it", async () => {
    const reply = await slash("project-ui")
    const address = /runs at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(reply)?.[1]
    expect(address).toBeDefined()
    const session = await (await fetch(`${address}api/session`)).json()
    expect(session).toMatchObject({ actions: true, login_required: false })
    expect(await slash("project-ui")).toContain(`runs at ${address}`)
    expect(await slash("project-ui", "stop")).toStartWith("Stopped the dashboard")
    expect(await slash("project-ui", "stop")).toBe("No dashboard is running for this project.")
    // Started again, it says the new address, not the old one.
    const again = /runs at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(await slash("project-ui", "--read-only"))?.[1]
    expect((await (await fetch(`${again}api/session`)).json()).actions).toBe(false)
    expect(await slash("project-ui", "stop")).toStartWith("Stopped the dashboard")
  }, 60_000)

  test("without the project tool, a command says how to install it", async () => {
    const without = recordingContext(project)
    process.env.SDD_PROJECT_CLI = path.join(root, "missing")
    await load(plugin, without.context)
    process.env.SDD_PROJECT_CLI = path.join(root, "sdd-harness")
    const command = without.commands.get("project-doctor")
    if (!command) throw new Error("no command")
    await typed(command, "")
    expect(existsSync(path.join(root, "missing"))).toBe(false)
    expect(without.messages.at(-1)?.text).toContain("## Project tool (exit 127)\nThe project tool (sdd-harness) is not installed. Install it with this fork's installer: install-sdd.sh --project")
  })
})
