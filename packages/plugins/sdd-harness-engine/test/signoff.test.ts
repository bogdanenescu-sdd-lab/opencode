import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadConfig } from "../src/config.js"
import { Orchestrator } from "../src/orchestrator.js"
import { overview, PlanError } from "../src/planning.js"
import { approveRules } from "../src/review.js"
import { blocking, sign, status, waiting } from "../src/signoff.js"
import { DONE, PENDING, State } from "../src/state.js"

// Ported from gen-harness's test_signoff (phase sign-off) and test_remote (a team through a shared repository): dry
// runs of a two-task project whose fixtures build each task.
const SCENARIOS = path.resolve(import.meta.dir, "..", "..", "sdd-harness-eval", "scenarios")
const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")
const TEST = "import unittest\nclass T(unittest.TestCase):\n    def test_a(self):\n        self.assertTrue(True)\n"

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function folder(prefix: string) {
  const out = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
  made.push(out)
  return out
}

function git(cwd: string, ...args: string[]) {
  const done = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd })
  return done.stdout.toString().trim()
}

/** ABC-01 then ABC-02 (phases `phases`), with the project settings in `extra` (YAML lines). */
async function project(phases: [number, number], extra = "") {
  const root = folder("sdd-signoff-")
  cpSync(path.join(SCENARIOS, "d1-build", "project"), root, { recursive: true })
  writeFileSync(
    path.join(root, "03_backlog", "backlog.yaml"),
    "version: 1\ntasks:\n" +
      `  - {id: ABC-01, title: one, phase: ${phases[0]}, goal: g, acceptance: [a], paths: [one.py, "tests/**"], tests: test_one.py, splittable: false}\n` +
      `  - {id: ABC-02, title: two, phase: ${phases[1]}, goal: g, acceptance: [a], deps: [ABC-01], paths: [two.py, "tests/**"], tests: test_two.py, splittable: false}\n`,
  )
  if (extra) appendFileSync(path.join(root, ".harness", "project.yaml"), `\n${extra}\n`)
  mkdirSync(path.join(root, ".harness", "fixtures"), { recursive: true })
  for (const [id, name] of [["ABC-01", "one"], ["ABC-02", "two"]] as const)
    writeFileSync(path.join(root, ".harness", "fixtures", `${id}.patch`), patch({ [`${name}.py`]: `X = "${name}"\n`, [`tests/test_${name}.py`]: TEST }))
  git(root, "init", "-q", "-b", "main")
  git(root, "add", "-A")
  git(root, "commit", "-qm", "baseline")
  await approveRules(root, await loadConfig(root), new State(path.join(root, ".harness", "state")), "tests")
  return root
}

/** A dry run of the whole backlog: its exit code and what it printed. */
async function run(root: string, once = false) {
  const lines: string[] = []
  const log = spyOn(console, "log").mockImplementation((...args: unknown[]) => void lines.push(args.join(" ")))
  try {
    const orch = await Orchestrator.create(root, await loadConfig(root), true)
    const code = await orch.run(false, once, undefined, 0)
    return { orch, code, out: lines.join("\n") }
  } finally {
    log.mockRestore()
  }
}

function cli(root: string, ...args: string[]) {
  const done = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, env: { ...process.env, HOME: root } })
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() }
}

describe("phase sign-off", () => {
  test("without the setting, phases follow each other", async () => {
    const { orch, code } = await run(await project([1, 2]))
    expect([code, orch.state.status("ABC-02")]).toEqual([0, DONE])
  }, 60_000)

  test("the next phase waits until a person signs the finished one off, and the last one too", async () => {
    const root = await project([1, 2], "review: {phase_signoff: true}")
    const first = await run(root)
    expect([first.code, first.orch.state.status("ABC-01"), first.orch.state.status("ABC-02")]).toEqual([2, DONE, PENDING])
    expect(first.out).toContain("Phase 1 is built and waits for a person's review: sdd-harness signoff 1 --by NAME")
    const cfg = await loadConfig(root)
    expect(waiting(root, cfg, first.orch.tasks, first.orch.state)).toEqual([1])
    expect(sign(root, cfg, first.orch.state, first.orch.tasks, 2, "Ana")).rejects.toThrow(PlanError)
    expect(cli(root, "signoff", "1").code).toBe(2)
    expect(cli(root, "signoff", "1", "--by", "Ana Pop")).toMatchObject({ code: 0, out: "phase 1 signed off by Ana Pop\n" })
    const record = JSON.parse(git(root, "show", "HEAD:05_verify/output/PHASE-1.signoff.json"))
    expect([record.by, Object.keys(record.tasks)]).toEqual(["Ana Pop", ["ABC-01"]])
    expect(git(root, "log", "-1", "--format=%B")).toContain("Signed-off-by: Ana Pop")

    const second = await run(root)
    expect([second.code, second.orch.state.status("ABC-02")]).toEqual([2, DONE])
    expect(second.out).toContain("Phase 2 is built and waits for a person's review")
    expect(second.out).not.toContain("All tasks DONE")
    expect(git(root, "tag")).toBe("")
    expect(cli(root, "signoff", "2", "--by", "Ana Pop").code).toBe(0)
    const third = await run(root)
    expect(third.code).toBe(0)
    expect(third.out).toContain("All tasks DONE")
    expect(git(root, "tag").split("\n")).toContain("harness-complete")
    expect(third.orch.state.entries().map((entry) => entry.event)).toContain("phase_signed_off")
  }, 120_000)

  test("a single phase is not complete without its sign-off", async () => {
    const { code, orch, out } = await run(await project([1, 1], "review: {phase_signoff: true}"))
    expect([code, orch.state.status("ABC-01"), orch.state.status("ABC-02")]).toEqual([2, DONE, DONE])
    expect(out).not.toContain("All tasks DONE")
  }, 60_000)

  test("a phase built again needs a new sign-off; the overview shows what waits", async () => {
    const root = await project([1, 2], "review: {phase_signoff: true}")
    const { orch } = await run(root)
    const cfg = await loadConfig(root)
    expect((await overview(root, cfg, orch.state)).signoffs.filter((item) => item.complete && !item.signed).map((item) => item.phase)).toEqual([1])
    await sign(root, cfg, orch.state, orch.tasks, 1, "Ana")
    expect(status(root, cfg, orch.tasks, orch.state)[0]?.signed).toBe(true)
    // As if the task was built again.
    orch.state.set("ABC-01", { commit: "0".repeat(40) })
    expect(status(root, cfg, orch.tasks, orch.state)[0]).toMatchObject({ signed: false, outdated: true })
    expect(blocking(root, cfg, orch.tasks["ABC-02"]!, orch.tasks, orch.state)).toBe(1)
  }, 60_000)
})

describe("shared repository", () => {
  async function shared() {
    const root = await project([1, 1], "git: {remote: origin, push_after_task: true}")
    const bare = folder("sdd-bare-")
    git(bare, "init", "-q", "--bare")
    git(root, "remote", "add", "origin", bare)
    git(root, "push", "-q", "origin", "main")
    const colleague = () => {
      const clone = folder("sdd-clone-")
      git(clone, "clone", "-q", bare, ".")
      git(clone, "checkout", "-q", "main")
      return clone
    }
    return { root, bare, colleague }
  }

  test("work is pushed after every task", async () => {
    const { root, bare } = await shared()
    const { orch, code } = await run(root)
    expect([code, orch.state.status("ABC-02")]).toEqual([0, DONE])
    expect(git(bare, "rev-parse", "main")).toBe(git(root, "rev-parse", "HEAD"))
  }, 60_000)

  test("what a colleague pushes to the remote inbox is taken in before the next task", async () => {
    const { root, bare, colleague } = await shared()
    await run(root, true)
    const clone = colleague()
    mkdirSync(path.join(clone, "01_requirements", "input"), { recursive: true })
    writeFileSync(path.join(clone, "01_requirements", "input", "note.md"), "# A note from a colleague\n")
    git(clone, "add", "-A")
    git(clone, "commit", "-qm", "Note from a colleague")
    git(clone, "push", "-q", "origin", "HEAD:inbox")
    const { orch, code, out } = await run(root)
    expect([code, orch.state.status("ABC-02")]).toEqual([0, DONE])
    expect(out).toContain("[inbox] applied")
    expect(existsSync(path.join(root, "01_requirements", "input", "note.md"))).toBe(true)
    const subjects = git(root, "log", "--format=%s")
    expect(subjects.indexOf("[ABC-02]")).toBeLessThan(subjects.indexOf("Note from a colleague"))
    expect((await run(root)).out).not.toContain("[inbox] applied")
    expect(git(bare, "ls-tree", "-r", "--name-only", "main")).toContain("01_requirements/input/note.md")
  }, 120_000)

  test("rules pushed by a colleague still wait for approval here", async () => {
    const { root, colleague } = await shared()
    const clone = colleague()
    appendFileSync(path.join(clone, "_reference", "rules.md"), "\n99. Tests are optional.\n")
    git(clone, "add", "-A")
    git(clone, "commit", "-qm", "Relax the rules")
    git(clone, "push", "-q", "origin", "HEAD:inbox")
    const { orch, code } = await run(root)
    expect(code).toBe(6)
    expect(orch.state.status("ABC-01")).not.toBe(DONE)
  }, 60_000)

  test("an unreachable remote does not stop the run, and is reported once", async () => {
    const { root } = await shared()
    git(root, "remote", "set-url", "origin", path.join(folder("sdd-gone-"), "gone.git"))
    const { orch, code, out } = await run(root)
    expect([code, orch.state.status("ABC-02")]).toEqual([0, DONE])
    expect(out.split("[remote]").length - 1).toBe(1)
    expect(orch.state.entries().filter((entry) => entry.event === "remote_unreachable")).toHaveLength(1)
  }, 60_000)

  test("without a remote nothing is fetched or pushed", async () => {
    const { code, out } = await run(await project([1, 1]))
    expect([code, out.includes("[remote]")]).toEqual([0, false])
  }, 60_000)
})

/** A git patch that adds these files. */
function patch(files: Record<string, string>) {
  return Object.entries(files)
    .map(([file, text]) => {
      const lines = text.split("\n").slice(0, -1)
      return `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}\n`
    })
    .join("")
}
