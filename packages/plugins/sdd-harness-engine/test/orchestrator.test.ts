import { afterAll, describe, expect, test } from "bun:test"
import { appendFileSync, cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadConfig } from "../src/config.js"
import { changes, CODE, CONFIG } from "../src/governance.js"
import { Orchestrator, RULES, Stop } from "../src/orchestrator.js"
import { approveRules } from "../src/review.js"
import { startingPoint } from "../src/attempts.js"
import { State } from "../src/state.js"

// The whole run loop is compared with gen-harness on the evaluation scenarios (sdd-harness-eval, parity.test.ts);
// these are the parts a scenario does not reach. The project is the provider-failure scenario's, on top of the
// project of the scenario it builds on.
const SCENARIOS = path.resolve(import.meta.dir, "..", "..", "sdd-harness-eval", "scenarios")
const LAYERS = [path.join(SCENARIOS, "d1-build", "project"), path.join(SCENARIOS, "d6-provider-failures", "project")]
const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-orch-")))
  made.push(root)
  for (const layer of LAYERS) cpSync(layer, root, { recursive: true })
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root })
  git("init", "-q", "-b", "main")
  git("add", "-A")
  git("commit", "-qm", "baseline")
  return { root, git }
}

function cli(root: string, ...args: string[]) {
  const done = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, env: { ...process.env, HOME: root } })
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() }
}

describe("rules", () => {
  test("rules never approved wait for a person; approving commits the lock and records who", async () => {
    const { root, git } = project()
    const cfg = await loadConfig(root)
    expect(changes(root, cfg)).toEqual([{ file: ".harness/rules.lock", change: "never approved" }])
    const state = new State(path.join(root, ".harness", "state"))
    const out = await approveRules(root, cfg, state, "  Ana   Pop ")
    expect(out.approved).toHaveLength(1)
    expect(changes(root, cfg)).toEqual([])
    const lock = JSON.parse(readFileSync(path.join(root, ".harness", "rules.lock"), "utf8"))
    expect([lock.approved_by, lock.enforce, Object.keys(lock.files)]).toEqual(["Ana Pop", true, expect.arrayContaining([CONFIG, CODE])])
    expect(git("log", "-1", "--format=%B").stdout.toString()).toContain("Approved-by: Ana Pop")
    expect(state.entries().at(-1)).toMatchObject({ event: "rules_approved", by: "Ana Pop", queued: false })
  })

  test("a changed rule file is a change to approve again, and a run stops for it", async () => {
    const { root } = project()
    const cfg = await loadConfig(root)
    await approveRules(root, cfg, new State(path.join(root, ".harness", "state")), "Ana")
    appendFileSync(path.join(root, "_reference", "rules.md"), "\nOne more rule.\n")
    expect(changes(root, cfg)).toEqual([{ file: "_reference/rules.md", change: "changed" }])
    const orch = await Orchestrator.create(root, cfg, true)
    expect(await orch.run(false, false, undefined, 0)).toBe(RULES)
  })

  test("on the command line: status names what changed (6), approve needs a name (2)", () => {
    const { root } = project()
    const status = cli(root, "rules")
    expect([status.code, status.out]).toEqual([6, expect.stringContaining("  never approved  .harness/rules.lock\n")])
    expect(cli(root, "rules", "approve").code).toBe(2)
    const approve = cli(root, "rules", "approve", "--by", "eval")
    expect([approve.code, approve.out.trim()]).toEqual([0, "1 rule change(s) approved by eval"])
    expect(cli(root, "rules").out).toContain("rules approved by eval on ")
  })
})

describe("run", () => {
  test("a setting the port does not carry out yet stops the run instead of being ignored", async () => {
    const { root } = project()
    const cfg = await loadConfig(root, { overrides: { review: { phase_signoff: true } } })
    const orch = await Orchestrator.create(root, cfg, true)
    expect(orch.run(false, false, undefined, 0)).rejects.toThrow(Stop)
  })

  test("unblock knows only the backlog's tasks", () => {
    const { root } = project()
    expect(cli(root, "unblock", "NOPE-1")).toMatchObject({ code: 2, err: "error: no task 'NOPE-1' in the backlog\n" })
    expect(cli(root, "unblock", "PRV-01")).toMatchObject({ code: 0, out: "PRV-01 -> PENDING\n" })
  })
})

describe("resuming", () => {
  test("a resumed task starts from the current commit in a worktree, from its checkpoint in place (findings.md 3)", () => {
    const record = { attempts: 2, checkpoint: "old" }
    expect(startingPoint(record, "head", true)).toBe("head")
    expect(startingPoint(record, "head", false)).toBe("old")
    expect(startingPoint({ attempts: 0, checkpoint: "old" }, "head", false)).toBe("head")
  })
})
