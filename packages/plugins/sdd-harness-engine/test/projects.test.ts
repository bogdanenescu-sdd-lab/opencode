import { describe, expect, test } from "bun:test"
import { readdirSync } from "node:fs"
import path from "node:path"
import { load, validate } from "../src/backlog.js"
import { loadConfig } from "../src/config.js"
import { ContextBuilder } from "../src/context.js"
import { decisionsFor, problems as documentProblems, waiting } from "../src/documents.js"
import { forTask as layoutFor, scan, taskProblems as layoutTaskProblems } from "../src/layout.js"
import { alwaysText, forTask as rulesFor, names as topicNames, problems as ruleProblems } from "../src/rules.js"
import { check as traceCheck, sectionHashes, stale } from "../src/trace.js"

const PROJECTS = path.join(import.meta.dir, "fixtures", "projects")
const EXTRAS = { verify: "- `make test`", failure: "Gate `tests` failed: 1 test failed", history: "attempt 1 (implement): tests" }

// Expected results recorded from gen-harness 1.14.2 by script/record-project-baseline.py.
describe.each(readdirSync(PROJECTS))("project %s, as gen-harness 1.14.2 sees it", (name) => {
  const root = path.join(PROJECTS, name)
  const setup = (async () => {
    const cfg = await loadConfig(root)
    const tasks = await load(root, cfg)
    return { cfg, tasks, expected: await Bun.file(path.join(root, "expected.json")).json() }
  })()

  test("the backlog's problems", async () => {
    const { cfg, tasks, expected } = await setup
    expect(await validate(root, tasks, cfg)).toEqual(expected.validate)
  })

  test("the gaps in the chain from requirement to task", async () => {
    const { cfg, tasks, expected } = await setup
    expect(traceCheck(root, tasks, cfg)).toEqual(expected.trace)
  })

  test("the format problems of every document", async () => {
    const { cfg, expected } = await setup
    expect(documentProblems(root, cfg)).toEqual(expected.documents)
  })

  test("the structure scan", async () => {
    const { cfg, expected } = await setup
    expect(scan(root, cfg)).toEqual(expected.layout)
  })

  test("the rule topics and the standing rules", async () => {
    const { cfg, expected } = await setup
    expect({ problems: ruleProblems(root, cfg), always: alwaysText(root, cfg), names: topicNames(root, cfg) }).toEqual(expected.rules)
    expect(new ContextBuilder(root, cfg).identity()).toBe(expected.identity)
  })

  test("each task's rules, decisions, approvals, layout and contracts", async () => {
    const { cfg, tasks, expected } = await setup
    const builder = new ContextBuilder(root, cfg)
    const contract = (mode: string, task: (typeof tasks)[string], extras: Record<string, string>) => {
      try {
        return builder.build(mode, task, extras)
      } catch (error) {
        return { error: (error as Error).constructor.name, message: (error as Error).message }
      }
    }
    for (const [id, task] of Object.entries(tasks))
      expect({
        rules: rulesFor(root, cfg, task),
        decisions: decisionsFor(root, cfg, task),
        waiting: waiting(root, task, cfg),
        layout: layoutFor(cfg, task),
        layout_problems: layoutTaskProblems(root, task, cfg),
        implement: contract("implement", task, {}),
        fix: contract("fix", task, EXTRAS),
      }).toEqual(expected.tasks[id])
  })
})

describe("staleness", () => {
  const root = path.join(PROJECTS, "shop")
  // Hashes gen-harness 1.14.2 computes for the same references (trace.section_hashes).
  const EXPECTED = {
    "02_specs/output/orders.md#place": "abeb04f0d85757c0",
    "02_specs/output/billing.md": "fba72e5a925e5cf4",
    "02_specs/output/none.md#x": "missing",
  }

  test("a cited section is hashed as gen-harness hashes it", () => {
    expect(sectionHashes(root, Object.keys(EXPECTED))).toEqual(EXPECTED)
  })

  test("a finished task whose cited section changed is stale; others are not", async () => {
    const cfg = await loadConfig(root)
    const tasks = await load(root, cfg)
    const records: Record<string, Record<string, unknown>> = {
      "SH-01": { status: "DONE", spec_sha: { "02_specs/output/orders.md#place": "0000000000000000" } },
      "SH-02": { status: "DONE", spec_sha: { "02_specs/output/billing.md#pay": sectionHashes(root, ["02_specs/output/billing.md#pay"])["02_specs/output/billing.md#pay"] } },
      "SH-03": { status: "PENDING", spec_sha: {} },
    }
    const state = { has: (id: string) => id in records, task: (id: string) => records[id] ?? {} }
    expect(stale(root, tasks, state)).toEqual([["SH-01", "02_specs/output/orders.md#place"]])
  })
})
