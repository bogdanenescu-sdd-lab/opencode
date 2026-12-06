import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { Effect, Fiber } from "effect"
import { createRoot, createSignal } from "solid-js"
import plugin from "../index.js"
import { panelLines } from "../src/features/panel/lines.js"
import type { Palette } from "../src/features/panel/palette.js"
import { ProjectSection } from "../src/features/panel/sidebar.js"
import { createPanelState } from "../src/features/panel/state.js"
import { watchFiles } from "../src/features/panel/use-case.js"
import type { Snapshot } from "../src/shared/rpc.js"
import { load, recordingContext } from "./support.js"

// The project panel in the terminal UI (HX-14). Its figures come from `sdd-harness status --json`, and the acceptance
// is that the panel says what `sdd-harness status --cost` says on the same project.

const ENGINE = path.resolve(import.meta.dir, "..", "..", "sdd-harness-engine", "src", "cli.ts")
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-project-panel-")))
const home = path.join(root, "home")
const project = path.join(root, "project")
const launcher = path.join(root, "sdd-harness")

const palette: Palette = {
  base: RGBA.fromHex("#ffffff"),
  muted: RGBA.fromHex("#888888"),
  ok: RGBA.fromHex("#00cc00"),
  warning: RGBA.fromHex("#ddaa00"),
  error: RGBA.fromHex("#ee3333"),
}

const snapshotOf = (overrides: Partial<Snapshot> = {}): Snapshot => ({
  stages: [
    { name: "requirements", status: "DONE", attempts: 1 },
    { name: "specs", status: "RUNNING", attempts: 1 },
    { name: "backlog", status: "NOT_STARTED", attempts: 0 },
  ],
  tasks: { total: 5, counts: { BLOCKED: 1, DONE: 2, PENDING: 1, RUNNING: 1 } },
  running: [{ id: "CAL-02", title: "Subtract", step: "fix", attempt: 2, of: 4 }],
  next: { id: "CAL-04", title: "Divide" },
  cost: { attempts: 3, input_tokens: 3600, output_tokens: 1020, cache_write_tokens: 0, cache_read_tokens: 150, cost_usd: 0.0369, cost_text: "0.04" },
  runner: 4242,
  files: [],
  ...overrides,
})

/** Renders the section at a fixed size and reads the frame back as lines and as coloured spans. */
async function draw(snapshot: Snapshot | null | undefined, width: number) {
  const app = await testRender(() => <ProjectSection palette={palette} snapshot={snapshot} />, { width, height: 20 })
  try {
    await app.renderOnce()
    const spans = app.captureSpans().lines.flatMap((line) => line.spans)
    return {
      lines: app
        .captureCharFrame()
        .split("\n")
        .map((line) => line.trimEnd())
        .filter(Boolean),
      color: (text: string) => spans.find((span) => span.text.includes(text))?.fg.toInts(),
    }
  } finally {
    app.renderer.destroy()
  }
}

describe("the panel's lines", () => {
  test("stages, progress, the running task's step, the next task and the cost", () => {
    expect(panelLines(snapshotOf()).map((line) => line.text)).toEqual([
      "✓ requirements",
      "▶ specs, attempt 2",
      "· backlog",
      "2 of 5 tasks done",
      "1 to do · 1 running",
      "1 blocked",
      "▶ CAL-02 Subtract",
      "  fix, attempt 2 of 4",
      "next: CAL-04 Divide",
      "$0.04 · 3 attempts",
      "3600 in · 1020 out · 150 cache rd",
    ])
  })

  test("the cost is the engine's own figure, which rounds half to even", () => {
    const cost = { ...snapshotOf().cost!, cost_usd: 0.125, cost_text: "0.12" }
    expect(panelLines(snapshotOf({ cost }))).toContainEqual({ text: "$0.12 · 3 attempts", tone: "base" })
  })

  test("a task left RUNNING by a run that is gone resumes on the next run", () => {
    const lines = panelLines(snapshotOf({ runner: null }))
    expect(lines).toContainEqual({ text: "  stopped; resumes on the next run", tone: "warning" })
  })

  test("before the backlog and the first attempt", () => {
    expect(panelLines(snapshotOf({ tasks: { total: 0, counts: {} }, running: [], next: null, cost: null })).slice(3)).toEqual([
      { text: "no tasks in the backlog yet", tone: "muted" },
    ])
  })
})

describe("the sidebar section", () => {
  test.each([36, 60])("shows the lines in their colours at width %i", async (width) => {
    const frame = await draw(snapshotOf(), width)
    expect(frame.lines[0]).toBe("Project")
    expect(frame.lines).toContain("1 blocked")
    expect(frame.lines).toContain("$0.04 · 3 attempts")
    expect(frame.color("✓ requirements")).toEqual(palette.ok.toInts())
    expect(frame.color("1 blocked")).toEqual(palette.error.toInts())
    expect(frame.color("next: CAL-04")).toEqual(palette.muted.toInts())
  })

  test("outside a project, and before the plugin answers, it shows nothing", async () => {
    expect((await draw(null, 36)).lines).toEqual([])
    expect((await draw(undefined, 36)).lines).toEqual([])
  })
})

describe("keeping the panel current", () => {
  test("reads the status at the start, again when its folder's files change, and retries while the plugin is not loaded", async () => {
    const listeners: { changed?: (directory: string) => void } = {}
    const asked: string[] = []
    const answers: (Snapshot | Error)[] = [new Error("not loaded"), snapshotOf({ runner: 1 }), snapshotOf({ runner: 2 })]
    const [folder, setFolder] = createSignal<string | undefined>("/work/calc")
    const snapshot = createRoot(() =>
      createPanelState(
        {
          status: (directory) => {
            asked.push(directory)
            const next = answers.shift()
            return next instanceof Error || next === undefined ? Promise.reject(next) : Promise.resolve(next)
          },
          onChanged: (listener) => {
            listeners.changed = listener
            return () => {}
          },
          onReconnect: () => () => {},
          // The retry runs at once instead of after its delay.
          after: (_ms, run) => {
            queueMicrotask(run)
            return () => {}
          },
        },
        folder,
      ),
    )
    const until = async (done: () => boolean) => {
      for (let waited = 0; !done() && waited < 100; waited++) await Bun.sleep(5)
      expect(done()).toBe(true)
    }
    await until(() => snapshot()?.runner === 1)
    // Another project's files changing reads nothing.
    listeners.changed?.("/work/other")
    await Bun.sleep(20)
    expect(asked).toEqual(["/work/calc", "/work/calc"])
    listeners.changed?.("/work/calc")
    await until(() => snapshot()?.runner === 2)
    // Another session in another folder: the panel starts again for that folder.
    answers.push(snapshotOf({ runner: 3 }))
    setFolder("/work/shop")
    await until(() => snapshot()?.runner === 3)
    expect(asked.at(-1)).toBe("/work/shop")
  })

  test("a change during a read reads once more after it, not once per change", async () => {
    const listeners: { changed?: (directory: string) => void } = {}
    const pending: ((value: Snapshot) => void)[] = []
    const snapshot = createRoot(() =>
      createPanelState(
        {
          status: () => new Promise<Snapshot>((resolve) => pending.push(resolve)),
          onChanged: (listener) => {
            listeners.changed = listener
            return () => {}
          },
          onReconnect: () => () => {},
          after: () => () => {},
        },
        () => "/work/calc",
      ),
    )
    expect(pending.length).toBe(1)
    for (const _ of [1, 2, 3]) listeners.changed?.("/work/calc")
    expect(pending.length).toBe(1)
    pending[0]?.(snapshotOf({ runner: 1 }))
    await Bun.sleep(5)
    expect(pending.length).toBe(2)
    pending[1]?.(snapshotOf({ runner: 2 }))
    await Bun.sleep(5)
    expect(pending.length).toBe(2)
    expect(snapshot()?.runner).toBe(2)
  })

  test("says `changed` when a watched file is written, created or removed", async () => {
    const folder = mkdtempSync(path.join(tmpdir(), "sdd-project-watch-"))
    const file = path.join(folder, "state.json")
    const changes: number[] = []
    const fiber = Effect.runFork(watchFiles(() => [file], () => Effect.sync(() => changes.push(Date.now())), "10 millis"))
    const until = async (count: number) => {
      for (let waited = 0; changes.length < count && waited < 200; waited++) await Bun.sleep(10)
      expect(changes.length).toBe(count)
    }
    try {
      writeFileSync(file, "{}")
      await until(1)
      // A save renames a new file over the old one.
      writeFileSync(`${file}.tmp`, '{"a":1}')
      await Bun.sleep(20)
      Bun.spawnSync(["mv", `${file}.tmp`, file])
      await until(2)
      rmSync(file)
      await until(3)
    } finally {
      await Effect.runPromise(Fiber.interrupt(fiber))
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

describe("the panel against the project tool", () => {
  beforeAll(() => {
    for (const folder of [home, project]) mkdirSync(folder)
    // The launcher warns on stderr first, as a wrapper might: the panel reads stdout only.
    writeFileSync(launcher, `#!/bin/sh\necho 'warning: a note on stderr' >&2\nHOME='${home}' exec '${process.execPath}' '${ENGINE}' "$@"\n`)
    chmodSync(launcher, 0o755)
    process.env.SDD_PROJECT_CLI = launcher
  })
  afterAll(() => {
    delete process.env.SDD_PROJECT_CLI
    rmSync(root, { recursive: true, force: true })
  })

  test("matches `sdd-harness status --cost` after a task was built", async () => {
    const recorded = recordingContext(project)
    await load(plugin, recorded.context)
    const status = () => Effect.runPromise(recorded.handlers.get("sdd.project")?.status?.({} as never) as Effect.Effect<Snapshot | null>)
    // Not a project yet.
    expect(await status()).toBeNull()

    const env = { ...process.env, HOME: home }
    const run = (...args: string[]) => Bun.spawnSync([launcher, ...args], { cwd: project, env })
    const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: project, env })
    git("init", "-q", "-b", "main")
    git("commit", "-q", "--allow-empty", "-m", "start")
    run("init", "--profile", "python-unittest", "--name", "Calc", "--package", "calc", "--model", "example/model-1")
    writeFileSync(
      path.join(project, "03_backlog", "backlog.yaml"),
      "version: 1\ntasks:\n  - id: CAL-01\n    title: Add\n    phase: 1\n    kind: implement\n    goal: add(a, b)\n    acceptance: [\"add(1, 2) returns 3\"]\n    paths: [calc.py, tests/**]\n    tests: test_calc.py\n    splittable: false\n",
    )
    const fixtures = path.join(project, ".harness", "fixtures")
    mkdirSync(fixtures, { recursive: true })
    writeFileSync(
      path.join(fixtures, "CAL-01.patch"),
      "diff --git a/calc.py b/calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/calc.py\n@@ -0,0 +1,2 @@\n+def add(a, b):\n+    return a + b\ndiff --git a/tests/__init__.py b/tests/__init__.py\nnew file mode 100644\nindex 0000000..e69de29\ndiff --git a/tests/test_calc.py b/tests/test_calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/tests/test_calc.py\n@@ -0,0 +1,8 @@\n+import unittest\n+\n+from calc import add\n+\n+\n+class TestAdd(unittest.TestCase):\n+    def test_add(self):\n+        self.assertEqual(add(1, 2), 3)\n",
    )
    writeFileSync(path.join(fixtures, "CAL-01.usage.json"), JSON.stringify({ input_tokens: 1200, output_tokens: 340, cache_write_tokens: 10, cache_read_tokens: 50, cost_usd: 0.0123 }))
    git("add", "-A")
    git("commit", "-qm", "project")
    expect(run("run", "--dry-run", "--once").exitCode).toBe(0)

    const snapshot = await status()
    if (snapshot === null) throw new Error("no status")
    const lines = panelLines(snapshot).map((line) => line.text)
    // The `total` row of `status --cost`: attempts, input, output, cache wr, cache rd, cost $.
    const total = run("status", "--cost").stdout.toString().split("\n").find((line) => line.startsWith("all "))?.trim().split(/\s+/).slice(1) ?? []
    const [attempts, input, output, written, read, cost] = total
    expect(lines).toContain(`$${cost} · ${attempts} attempt`)
    expect(lines).toContain(`${input} in · ${output} out · ${written} cache wr · ${read} cache rd`)
    // And its progress is what `status` counts.
    expect(run("status").stdout.toString().split("\n")[0]).toBe("DONE=1")
    expect(lines).toContain("1 of 1 tasks done")
  }, 120_000)
})
