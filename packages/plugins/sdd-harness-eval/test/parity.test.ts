import { describe, expect, test } from "bun:test"
import { readdirSync } from "node:fs"
import path from "node:path"
import { deliberate, differences } from "../src/compare.js"
import { BASELINE, baseline, runScenario, SCENARIOS } from "../src/scenario.js"

// EV-B: each scenario through the TypeScript engine gives gen-harness 1.14.2's snapshot, apart from the differences
// the port makes on purpose, which scenarios/<name>/port.json lists with the value of each engine and the reason.
const NAMES = readdirSync(BASELINE)
  .filter((file) => file.startsWith("d") && file !== "d4-gates.json")
  .map((file) => file.replace(/\.json$/, ""))

describe("parity with gen-harness 1.14.2", () => {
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
