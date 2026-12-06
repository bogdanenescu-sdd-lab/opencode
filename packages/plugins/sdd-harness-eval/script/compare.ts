// Runs scenarios through the TypeScript engine and lists where the snapshot differs from gen-harness's baseline,
// apart from the scenario's deliberate differences (scenarios/<name>/port.json).
//
//   bun script/compare.ts [scenario ...]        (default: every scenario that has a baseline)
//   bun script/compare.ts --accept SCENARIO "reason"
//                                               writes the scenario's current differences into its port.json, each
//                                               with both engines' values and the reason, for review like a baseline;
//                                               a difference accepted before keeps its own reason

import { readdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { deliberate, differences } from "../src/compare.js"
import { BASELINE, baseline, runScenario, SCENARIOS } from "../src/scenario.js"

if (process.argv[2] === "--accept") {
  const [, , , name, reason] = process.argv
  if (!name || !reason) throw new Error('usage: bun script/compare.ts --accept SCENARIO "reason"')
  const found = differences(baseline(name), JSON.parse(JSON.stringify(runScenario(name))))
  // A difference already accepted keeps its reason, also when a line added before it moved it to another path.
  const earlier = Object.values(deliberate(path.join(SCENARIOS, name)))
  const same = (item: { baseline: unknown; port: unknown }, known: { baseline: unknown; port: unknown }) =>
    JSON.stringify([item.baseline, item.port]) === JSON.stringify([known.baseline, known.port])
  const port = Object.fromEntries(
    found.map((item) => [item.path, { baseline: item.baseline, port: item.port, reason: earlier.find((known) => same(item, known))?.reason ?? reason }]),
  )
  writeFileSync(path.join(SCENARIOS, name, "port.json"), `${JSON.stringify(port, null, 2)}\n`)
  console.log(`${name}: ${found.length} deliberate difference(s) written to port.json`)
  process.exit(0)
}

const names =
  process.argv.slice(2).length > 0
    ? process.argv.slice(2)
    : readdirSync(BASELINE)
        .filter((file) => file.endsWith(".json") && !["d4-gates.json", "engine.json"].includes(file))
        .map((file) => file.replace(/\.json$/, ""))
let failed = 0
for (const name of names) {
  const known = deliberate(path.join(SCENARIOS, name))
  const found = differences(baseline(name), JSON.parse(JSON.stringify(runScenario(name))))
  const unexpected = found.filter((item) => JSON.stringify(known[item.path] && { baseline: known[item.path]?.baseline, port: known[item.path]?.port }) !== JSON.stringify({ baseline: item.baseline, port: item.port }))
  failed += unexpected.length > 0 ? 1 : 0
  console.log(`${name}: ${unexpected.length === 0 ? `same as the baseline (${found.length} deliberate difference(s))` : `${unexpected.length} unexpected difference(s)`}`)
  for (const item of unexpected.slice(0, 80)) console.log(`  ${item.path}: expected ${short(item.baseline)}, got ${short(item.port)}`)
}
process.exit(failed > 0 ? 1 : 0)

function short(value: unknown) {
  const text = JSON.stringify(value) ?? "undefined"
  return text.length > 400 ? `${text.slice(0, 400)}...` : text
}
