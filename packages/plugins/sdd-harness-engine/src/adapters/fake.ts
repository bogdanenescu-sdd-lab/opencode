// The dry-run adapter: applies <fixtures_dir>/<TASK>.patch in the checkout if present, else does nothing. It exercises
// the state machine, the gates and the git checkpoints without a model. <TASK>.usage.json, when present, is reported
// as the attempt's token use ({"input_tokens": .., "output_tokens": .., "cost_usd": ..}). Ported from gen-harness
// adapters/fake.py.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { ExecEnv } from "../execenv.js"
import { newResult, type RunRequest, type RunResult } from "./base.js"

export class FakeAdapter {
  readonly name = "fake"
  readonly planningModel = ""
  execenv?: ExecEnv

  constructor(
    /** the main checkout: fixtures are read from here and applied in the attempt's checkout */
    readonly root: string,
    readonly fixturesDir = ".harness/fixtures",
  ) {}

  version() {
    return ""
  }

  ensureReady() {
    return true
  }

  preflightChecks() {
    return []
  }

  describe() {
    return { adapter: this.name, adapter_version: "" }
  }

  async run(req: RunRequest) {
    mkdirSync(req.runDir, { recursive: true })
    const patch = path.join(this.root, this.fixturesDir, `${req.taskId}.patch`)
    if (existsSync(patch)) Bun.spawnSync(["git", "apply", patch], { cwd: req.workdir })
    writeFileSync(
      path.join(req.runDir, "transcript.jsonl"),
      `${JSON.stringify({ type: "result", subtype: "success", num_turns: 0, result: "fake adapter" })}\n`,
    )
    const result = newResult(0, { subtype: "success", final_text: "fake adapter", model: req.model || "fake" })
    // Lets a dry run exercise the cost ledger and the budgets.
    const usage = path.join(this.root, this.fixturesDir, `${req.taskId}.usage.json`)
    if (!existsSync(usage)) return result
    const fields: Record<string, unknown> = JSON.parse(readFileSync(usage, "utf8"))
    return { ...result, ...Object.fromEntries(Object.entries(fields).filter(([key]) => key in result)) } as RunResult
  }
}
