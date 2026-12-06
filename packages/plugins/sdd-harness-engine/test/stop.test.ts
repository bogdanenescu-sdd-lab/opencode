import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { forget, running, stopAll, track } from "../src/children.js"
import { initProject } from "../src/scaffold.js"

// A run that is stopped ends what it started (children.ts; findings.md 10). gen-harness's stop reached only the run's
// own process group, so a model attempt or a gate in its own group ran on.

const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")
const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe("the started process groups", () => {
  test("stopAll ends every tracked group, including what ignores SIGTERM", async () => {
    const polite = Bun.spawn(["sh", "-c", "sleep 60"], { detached: true })
    const stubborn = Bun.spawn(["sh", "-c", "trap '' TERM; sleep 60 & wait"], { detached: true })
    track(polite.pid)
    track(stubborn.pid)
    expect(running()).toEqual([polite.pid, stubborn.pid])
    await stopAll(1)
    await Promise.all([polite.exited, stubborn.exited])
    expect([alive(polite.pid), alive(stubborn.pid)]).toEqual([false, false])
    // The engine forgets a group when its process closes (execenv, adapters/base); here the test does.
    forget(polite.pid)
    forget(stubborn.pid)
    expect(running()).toEqual([])
    // A stop that has ended leaves new groups alone (a test process runs many files).
    const later = Bun.spawn(["sh", "-c", "sleep 30"], { detached: true })
    track(later.pid)
    await Bun.sleep(300)
    expect(alive(later.pid)).toBe(true)
    later.kill("SIGKILL")
    forget(later.pid)
  })
})

describe("stopping a run", () => {
  test("SIGTERM ends the gate it is running, and the next run takes the task up again", async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-stop-")))
    made.push(root)
    const home = path.join(root, "home")
    const project = path.join(root, "project")
    mkdirSync(home)
    mkdirSync(project)
    const env = { ...process.env, HOME: home }
    const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: project, env })
    git("init", "-q", "-b", "main")
    git("commit", "-q", "--allow-empty", "-m", "start")
    await initProject(project, "python-unittest", "Calc", "calc")
    // The tests gate sleeps for a length of its own, so the test can find it (the shell replaces itself with sleep).
    const marker = `sleep 60.${process.pid % 997}`
    const config = path.join(project, ".harness", "project.yaml")
    writeFileSync(config, `${await Bun.file(config).text()}\ngates:\n  commands:\n    tests: "${marker}"\n`)
    writeFileSync(
      path.join(project, "03_backlog", "backlog.yaml"),
      "version: 1\ntasks:\n  - id: CAL-01\n    title: Add\n    phase: 1\n    kind: implement\n    goal: add(a, b)\n    acceptance: [\"add(1, 2) returns 3\"]\n    paths: [calc.py, tests/**]\n    tests: test_calc.py\n    splittable: false\n",
    )
    mkdirSync(path.join(project, ".harness", "fixtures"), { recursive: true })
    writeFileSync(
      path.join(project, ".harness", "fixtures", "CAL-01.patch"),
      [
        "diff --git a/calc.py b/calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/calc.py\n@@ -0,0 +1,2 @@\n+def add(a, b):\n+    return a + b\n",
        "diff --git a/tests/__init__.py b/tests/__init__.py\nnew file mode 100644\nindex 0000000..e69de29\n",
        "diff --git a/tests/test_calc.py b/tests/test_calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/tests/test_calc.py\n@@ -0,0 +1,8 @@\n+import unittest\n+\n+from calc import add\n+\n+\n+class TestAdd(unittest.TestCase):\n+    def test_add(self):\n+        self.assertEqual(add(1, 2), 3)\n",
      ].join(""),
    )
    // Changing a gate's command is a rule change a person approves.
    Bun.spawnSync(["bun", CLI, "rules", "approve", "--by", "Tester"], { cwd: project, env })
    git("add", "-A")
    git("commit", "-qm", "project")

    const run = Bun.spawn(["bun", CLI, "run", "--dry-run", "--once"], { cwd: project, env, stdout: "pipe", stderr: "pipe" })
    const gate = () =>
      Bun.spawnSync(["pgrep", "-f", marker])
        .stdout.toString()
        .split("\n")
        .filter(Boolean)
        .map(Number)
    const deadline = Date.now() + 60_000
    while (gate().length === 0 && Date.now() < deadline && run.exitCode === null) await Bun.sleep(200)
    if (gate().length === 0) {
      run.kill("SIGKILL")
      throw new Error(`the gate never started:\n${await new Response(run.stdout).text()}\n${await new Response(run.stderr).text()}`)
    }
    const stopped = Date.now()
    run.kill("SIGTERM")
    expect(await run.exited).toBe(143)
    expect(Date.now() - stopped).toBeLessThan(15_000)
    expect(await new Response(run.stderr).text()).toContain("the task resumes on the next run")
    expect(gate()).toEqual([])
    await Bun.sleep(3000)
    expect(gate()).toEqual([])

    // The interrupted task runs again, from the start, with the stack's own tests command.
    writeFileSync(config, (await Bun.file(config).text()).replace(marker, "python3 -m unittest discover -s tests -t . -p '{tests}'"))
    Bun.spawnSync(["bun", CLI, "rules", "approve", "--by", "Tester"], { cwd: project, env })
    git("add", "-A")
    git("commit", "-qm", "fast tests")
    const again = Bun.spawnSync(["bun", CLI, "run", "--dry-run", "--once"], { cwd: project, env })
    expect(again.stdout.toString()).toContain("CAL-01")
    const status = Bun.spawnSync(["bun", CLI, "status"], { cwd: project, env }).stdout.toString()
    expect(status).toContain("DONE=1")
  }, 120_000)
})
