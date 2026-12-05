import { describe, expect, test } from "bun:test"
import { readFileSync, rmSync } from "node:fs"
import path from "node:path"
import type { Task } from "../src/backlog.js"
import { readdirSync } from "node:fs"
import { CATALOG, loadPlugins } from "../src/gates.js"
import { materialize, normal } from "./replay.js"

// D4 of the evaluation data (packages/plugins/sdd-harness-eval): every input gen-harness 1.14.2's own detection tests
// gave a bundled gate, with the verdict it gave. The bundled gates of this engine must give the same.
// Every bundled gate, by name (the sample's `module` names the first catalog module its test loaded, not always this gate's).
const ALL = readdirSync(CATALOG).filter((file) => file.endsWith(".ts") && file !== "common.ts").map((file) => `catalog:${file.slice(0, -3)}`)
const EVAL = path.join(import.meta.dir, "..", "..", "sdd-harness-eval")
const SAMPLES: Sample[] = JSON.parse(readFileSync(path.join(EVAL, "scenarios", "d4-gates", "samples.json"), "utf8"))
const VERDICTS: Record<string, unknown> = JSON.parse(readFileSync(path.join(EVAL, "baseline", "d4-gates.json"), "utf8"))

interface Sample {
  id: string
  gate: string
  module: string
  task: Record<string, unknown> | null
  changed: string[]
  locked_changed: string[]
  cfg: Record<string, unknown>
  checkpoint: string | boolean | null
  files: { git: boolean; bundle?: string | null; indexed?: string[]; files: Record<string, string | null | { gzip_base64: string }> }
}

// What gen-harness's tests left out of a stand-in task (a SimpleNamespace with only the fields the gate reads).
const TASK = { id: "T-01", kind: "implement", reqs: [], paths: [], spec: [], gates: [], tests: "", min_tests: 1 }

describe("D4: gate samples recorded from gen-harness 1.14.2", () => {
  test("every sample has gen-harness's verdict", () => {
    expect(SAMPLES.map((sample) => sample.id).sort()).toEqual(Object.keys(VERDICTS).sort())
  })

  test.each(SAMPLES.map((sample) => [sample.id, sample] as const))(
    "%s",
    async (_, sample) => {
      const root = materialize(sample.files.files, sample.files.bundle ?? undefined, sample.files.git, sample.files.indexed ?? [])
      try {
        const gate = (await loadPlugins(root, ALL))[sample.gate]
        if (!gate) throw new Error(`${sample.module} has no gate ${sample.gate}`)
        const result = await gate({
          task: { ...TASK, ...(sample.task ?? {}) } as unknown as Task,
          changed: sample.changed,
          lockedChanged: sample.locked_changed,
          root,
          cfg: sample.cfg,
          checkpoint: typeof sample.checkpoint === "string" ? sample.checkpoint : undefined,
        })
        const actual = { ok: result.ok, summary: result.summary, detail: result.detail, kind: result.kind }
        expect(normal(actual, root)).toEqual(normal(VERDICTS[sample.id], root))
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
    30000,
  )
})
