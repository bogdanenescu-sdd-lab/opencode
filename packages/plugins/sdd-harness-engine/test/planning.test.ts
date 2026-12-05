import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadConfig } from "../src/config.js"
import { overview, PlanError, submissions, submit, withdraw } from "../src/planning.js"
import { approvable, approve, approveRules, document, saveDocument } from "../src/review.js"
import { State } from "../src/state.js"

// The planning stages themselves are compared with gen-harness on the p1-planning scenario (sdd-harness-eval);
// these are the people's side of the plan: submitting, approving and editing. The project is that scenario's.
const SCENARIOS = path.resolve(import.meta.dir, "..", "..", "sdd-harness-eval", "scenarios")
const REQUIREMENTS = "Status: draft\n\n# Business requirements\n\n## Add numbers {#req-add}\n**Statement:** A user can add two numbers.\n**Priority:** must\n**Acceptance:**\n- The sum of two numbers is shown\n**Source:** Add numbers (Ana)\n"

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

async function project() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-plan-")))
  made.push(root)
  for (const layer of ["d1-build", "p1-planning"]) cpSync(path.join(SCENARIOS, layer, "project"), root, { recursive: true })
  mkdirSync(path.join(root, "01_requirements", "output"), { recursive: true })
  writeFileSync(path.join(root, "01_requirements", "output", "requirements.md"), REQUIREMENTS)
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root })
  git("init", "-q", "-b", "main")
  git("add", "-A")
  git("commit", "-qm", "baseline")
  const cfg = await loadConfig(root)
  const state = new State(path.join(root, ".harness", "state"))
  await approveRules(root, cfg, state, "eval")
  return { root, cfg, state, git }
}

describe("submissions", () => {
  test("a submission is one commit under the input folder, listed newest first; it can be withdrawn", async () => {
    const { root, cfg, state, git } = await project()
    const out = await submit(root, cfg, state, "business", "  Subtract   numbers ", "Ana", "Users subtract two numbers.")
    expect(out.file).toMatch(/^01_requirements\/input\/business\/\d{8}-\d{6}-subtract-numbers\.md$/)
    const text = readFileSync(path.join(root, out.file), "utf8")
    expect(text).toMatch(/^---\nkind: business\ntitle: Subtract numbers\nauthor: Ana\nsubmitted: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d{4}\n---\n\n# Subtract numbers\n\nUsers subtract two numbers\.\n$/)
    expect(git("log", "-1", "--format=%B").stdout.toString()).toContain("Submitted-by: Ana")
    expect(submissions(root, cfg, state).map((item) => item.title)).toEqual(["Subtract numbers", "Fast answers", "Add numbers"])
    await withdraw(root, cfg, state, out.file, "Ana")
    expect(submissions(root, cfg, state).map((item) => item.title)).toEqual(["Fast answers", "Add numbers"])
    expect(state.entries().map((entry) => entry.event).slice(-2)).toEqual(["requirement_submitted", "requirement_withdrawn"])
  })

  test("what a person writes is checked: the kind, and each field's length", async () => {
    const { root, cfg, state } = await project()
    expect(submit(root, cfg, state, "wish", "Title", "Ana", "A body long enough.")).rejects.toThrow("kind must be one of business, technical")
    expect(submit(root, cfg, state, "business", "ab", "Ana", "A body long enough.")).rejects.toThrow(PlanError)
    expect(withdraw(root, cfg, state, "01_requirements/input/business/nope.md", "Ana")).rejects.toThrow("no such submission")
  })
})

describe("review", () => {
  test("approving sets the status in place, keeps the rest, and is one commit", async () => {
    const { root, cfg, state, git } = await project()
    expect(approvable(root, cfg)).toEqual(["01_requirements/output/requirements.md"])
    const out = await approve(root, cfg, state, undefined, "Dan")
    expect(out.approved).toEqual(["01_requirements/output/requirements.md"])
    expect(readFileSync(path.join(root, "01_requirements", "output", "requirements.md"), "utf8")).toBe(REQUIREMENTS.replace("Status: draft", "Status: approved"))
    expect(git("log", "-1", "--format=%B").stdout.toString()).toContain("Approve requirements.md\n\nApproved-by: Dan")
    expect((await approve(root, cfg, state, undefined, "Dan")).approved).toEqual([])
    expect(approve(root, cfg, state, ["03_backlog/backlog.yaml"], "Dan")).rejects.toThrow("only requirement, specification and decision documents can be approved")
  })

  test("an edited document is a draft again, and must keep its fixed format", async () => {
    const { root, cfg, state } = await project()
    await approve(root, cfg, state, undefined, "Dan")
    const rel = "01_requirements/output/requirements.md"
    const edited = await saveDocument(root, cfg, state, rel, REQUIREMENTS.replace("Status: draft", "Status: approved").replace("two numbers.", "two whole numbers."), "Dan")
    expect(edited).toEqual({ file: rel, changed: true, queued: false })
    expect(readFileSync(path.join(root, rel), "utf8")).toStartWith("Status: draft\n")
    expect(saveDocument(root, cfg, state, rel, "Status: draft\n\n# Business requirements\n\nno sections\n", "Dan")).rejects.toThrow("the document does not follow its fixed format")
    expect(document(root, cfg, state, rel)).toMatchObject({ file: rel, status: "draft", editable: true })
    expect(document(root, cfg, state, "calc.py")).toBeUndefined()
  })

  test("the overview says what may be done next", async () => {
    const { root, cfg, state } = await project()
    const plan = await overview(root, cfg, state)
    expect(plan.submissions).toHaveLength(2)
    // The requirement is not covered by any specification yet: the chain check reports it.
    expect(plan.ready).toEqual({ plan: true, approve: true, build: false, build_note: "the backlog has problems" })
    expect(plan.steps.map((step) => [step.key, step.state])).toEqual([
      ["requirements", "none"],
      ["specs", "none"],
      ["backlog", "none"],
    ])
  })
})
