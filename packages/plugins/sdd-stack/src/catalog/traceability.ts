// Gate `traceability`: every requirement id of the task (`reqs`) appears in a test file the task changed (as a name, a
// comment or a tag), so a requirement can be followed from backlog to commit to test. Ported from gen-harness
// catalog/traceability.py.

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { matches } from "../glob.js"
import { isMapping } from "../yaml.js"
import { isFile, readText, strings } from "./common.js"

export function gate(context: GateContext) {
  const gates = isMapping(context.cfg.gates) ? context.cfg.gates : {}
  const text = context.changed
    .filter((file) => matches(file, strings(gates.test_globs)))
    .map((rel) => path.join(context.root, rel))
    .filter(isFile)
    .map((file) => `${readText(file)}\n`)
    .join("")
  const missing = context.task.reqs.filter((id) => !text.includes(id))
  return new GateResult(
    "traceability",
    missing.length === 0,
    missing.length > 0 ? `requirement(s) without a test reference: ${missing.join(", ")}` : "requirements traced to tests",
    "",
  )
}

export const GATES = { traceability: gate }
