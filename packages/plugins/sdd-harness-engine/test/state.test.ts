import { describe, expect, test } from "bun:test"
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fixed, report } from "../src/costs.js"
import { BLOCKED, now, PENDING, RUNNING, State } from "../src/state.js"

const FIXTURES = path.join(import.meta.dir, "fixtures", "state")

// Ported from gen-harness tests/test_safety.py (StateIsSharedSafely, CrashRecovery, LedgerAndEvidence).
describe("state", () => {
  test("an unblock during a run is not overwritten by the runner", () => {
    const dir = folder()
    const runner = new State(dir)
    runner.set("A-01", { status: BLOCKED, reason: "x" })
    runner.set("A-02", { status: RUNNING })
    new State(dir).set("A-01", { status: PENDING, reason: null }) // `sdd-harness unblock` in another process
    runner.set("A-02", { attempts: 1 }) // the runner saves its own task afterwards
    expect(new State(dir).status("A-01")).toBe(PENDING)
    expect(new State(dir).task("A-02").attempts).toBe(1)
  })

  test("a second runner is refused and leaves the first runner's process id in place", () => {
    const dir = folder()
    const holder = new State(dir)
    expect(holder.acquireRunLock()).toBe(true)
    expect(new State(dir).acquireRunLock()).toBe(false)
    expect(readFileSync(path.join(dir, "run.lock"), "utf8")).toBe(String(process.pid))
    expect(new State(dir).runnerPid()).toBe(process.pid)
    holder.releaseRunLock()
    expect(new State(dir).runnerPid()).toBe(0)
    expect(new State(dir).acquireRunLock()).toBe(true)
  })

  test("reading creates nothing", () => {
    const dir = path.join(folder(), "state")
    expect(new State(dir).status("A-01")).toBe(PENDING)
    expect(existsSync(dir)).toBe(false)
  })

  test("a crash's RUNNING tasks go back to PENDING with their attempts, and orphans are listed", () => {
    const dir = folder()
    const state = new State(dir)
    state.set("A-01", { status: RUNNING, attempts: 2 })
    state.set("STAGE-1", { status: "DONE" })
    expect(new State(dir).recoverRunning()).toEqual(["A-01"])
    expect(new State(dir).task("A-01")).toMatchObject({ status: PENDING, attempts: 2 })
    expect(new State(dir).orphans({ "A-02": {} })).toEqual(["A-01"])
  })

  test("times are written like gen-harness's", () => {
    expect(now()).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d{4}$/)
  })
})

describe("ledger", () => {
  test("every entry names the engine and links to the one before; an edited or removed entry is detected", () => {
    const state = new State(folder())
    for (const index of [0, 1, 2, 3]) state.log("event", `T-${index}`)
    expect(state.entries().every((entry) => String(entry.engine).startsWith("0."))).toBe(true)
    expect(state.verifyChain()).toEqual([])
    const lines = readFileSync(state.ledgerPath, "utf8").split("\n").filter(Boolean)
    writeFileSync(state.ledgerPath, `${[lines[0], lines[1]?.replace("T-1", "T-9"), lines[2], lines[3]].join("\n")}\n`)
    expect(state.verifyChain().length).toBe(1)
    writeFileSync(state.ledgerPath, `${[lines[0], lines[2], lines[3]].join("\n")}\n`)
    expect(state.verifyChain().length).toBe(1)
  })

  test("a ledger gen-harness 1.14.2 wrote is continued with an intact chain", () => {
    const state = new State(folder())
    copyFileSync(path.join(FIXTURES, "gen-harness-ledger.jsonl"), state.ledgerPath)
    expect(state.verifyChain()).toEqual([])
    state.log("rules_approved", null, { by: "migration" })
    state.log("attempt", "ABC-02", { attempt: 1, mode: "implement" })
    expect(state.verifyChain()).toEqual([])
    expect(state.entries().map((entry) => entry.event)).toEqual(["run_started", "attempt", "task_done", "rules_approved", "attempt"])
  })
})

describe("costs", () => {
  test("the cost report is the one gen-harness 1.14.2 prints", async () => {
    const fixture = await Bun.file(path.join(FIXTURES, "cost-entries.json")).json()
    expect(report(fixture.entries, fixture.kinds)).toBe((await Bun.file(path.join(FIXTURES, "cost-report.txt")).text()).trimEnd())
  })

  test("an exact tie rounds to the even digit, as Python formats it", () => {
    expect([fixed(0.125, 2), fixed(0.135, 2), fixed(0.375, 2), fixed(2.5, 0), fixed(0.0194, 2)]).toEqual(["0.12", "0.14", "0.38", "2", "0.02"])
  })
})

function folder() {
  return mkdtempSync(path.join(tmpdir(), "sdd-state-"))
}
