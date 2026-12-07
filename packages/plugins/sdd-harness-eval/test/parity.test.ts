import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { deliberate, differences } from "../src/compare.js"
import { BASELINE, baseline, runScenario, SCENARIOS } from "../src/scenario.js"

// EV-B: each scenario through the TypeScript engine gives gen-harness 1.14.2's snapshot, apart from the differences
// the port makes on purpose, which scenarios/<name>/port.json lists with the value of each engine and the reason.
const NAMES = readdirSync(BASELINE)
  .filter((file) => file.endsWith(".json") && !["d4-gates.json", "engine.json"].includes(file))
  .map((file) => file.replace(/\.json$/, ""))

// The gates run python3's unittest, whose failure output (quoted into the next contract) differs between Python
// versions; the baseline was recorded with the Python CI has.
const RECORDED = JSON.parse(readFileSync(path.join(BASELINE, "engine.json"), "utf8")).python as string
const LOCAL = Bun.spawnSync(["python3", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"]).stdout.toString().trim()

// EV-1: the harness-parity CI job sets SDD_PARITY_REQUIRED, so a runner without that Python fails instead of skipping.
test.if(Boolean(process.env.SDD_PARITY_REQUIRED))("the parity suite runs where it is required", () => {
  expect(LOCAL).toBe(RECORDED)
})

describe.skipIf(LOCAL !== RECORDED)(`parity with gen-harness 1.14.2 (needs Python ${RECORDED} as python3, found ${LOCAL || "none"})`, () => {
  test.each(NAMES)(
    "%s",
    (name) => {
      const found = differences(baseline(name), JSON.parse(JSON.stringify(runScenario(name))))
      const known = deliberate(path.join(SCENARIOS, name))
      expect(Object.fromEntries(found.map((item) => [item.path, { baseline: item.baseline, port: item.port }]))).toEqual(
        Object.fromEntries(Object.entries(known).map(([at, item]) => [at, { baseline: item.baseline, port: item.port }])),
      )
    },
    // A scenario runs the real gates (python3 unittest) for every attempt.
    600_000,
  )
})
