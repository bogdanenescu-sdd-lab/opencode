import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { ModelAdapter, RunRequest, RunResult } from "../src/adapters/base.js"
import { make, planningChoice } from "../src/adapters/index.js"
import { OpenCodeAdapter, readRun } from "../src/adapters/opencode.js"
import { ExecEnv } from "../src/execenv.js"
import { callModel, unreachable } from "../src/modelcall.js"

// Every `opencode` adapter run and every model call gen-harness 1.14.2 made in its own opencode tests and in the
// evaluation scenarios, with gen-harness's result (script/record-worker-samples.py).
interface Sample {
  fn: string
  [key: string]: unknown
}
type Recorded = Omit<RunResult, "duration_s">
interface PythonRequest {
  task_id: string
  workdir: string
  run_dir: string
  contract_path: string
  contract_text: string
  identity_path: string
  identity_text: string
  scope_file: string
  max_turns: number
  model: string
  budget_usd: number
}

const SAMPLES: Sample[] = readFileSync(path.join(import.meta.dir, "fixtures", "worker", "samples.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line))
const RUNS = SAMPLES.filter((sample) => sample.fn === "adapter.run")
const CALLS = SAMPLES.filter((sample) => sample.fn === "modelcall.run")
const STANDIN = path.resolve(import.meta.dir, "..", "..", "sdd-harness-eval", "standin", "bin", "opencode")

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})
function folder() {
  const out = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-worker-")))
  made.push(out)
  return out
}

function request(recorded: PythonRequest): RunRequest {
  return {
    taskId: recorded.task_id,
    workdir: recorded.workdir,
    runDir: recorded.run_dir,
    contractPath: recorded.contract_path,
    contractText: recorded.contract_text,
    identityPath: recorded.identity_path,
    identityText: recorded.identity_text,
    scopeFile: recorded.scope_file,
    maxTurns: recorded.max_turns,
    model: recorded.model,
    budgetUsd: recorded.budget_usd,
  }
}

function withoutDuration(result: RunResult): Recorded {
  const { duration_s: _, ...rest } = result
  return rest
}

describe("opencode adapter samples", () => {
  test.each(RUNS.map((sample, index) => [index, sample] as const))("%d reads the run as gen-harness did", (_index, sample) => {
    const process = sample.process as { transcript: string; exit_code: number; timed_out: boolean }
    const expected = sample.result as Recorded
    const result = readRun(sample.cfg as Record<string, unknown>, {
      transcript: process.transcript,
      exitCode: process.exit_code,
      timedOut: process.timed_out,
      model: expected.model,
    })
    expect(withoutDuration(result)).toEqual(expected)
  })

  // The command line differs on purpose (differences.md, HX-8): no --dir (the CLI runs in the checkout, and
  // `opencode run` has no such flag), and --standalone --archived after `run`.
  test.each(RUNS.map((sample, index) => [index, sample] as const))("%d builds the same call", (_index, sample) => {
    const call = sample.process as { cmd: string[]; cwd: string; env: Record<string, string>; timeout: number }
    const adapter = new OpenCodeAdapter(sample.cfg as Record<string, unknown>, sample.model_cfg as Record<string, unknown>)
    const req = request(sample.request as PythonRequest)
    const promptFile = call.cmd[call.cmd.indexOf("-f") + 1] ?? ""
    const at = call.cmd.indexOf("--dir")
    const python = [...call.cmd.slice(0, at), ...call.cmd.slice(at + 2)]
    expect(adapter.argv(req, promptFile)).toEqual([...python.slice(0, 2), "--standalone", "--archived", ...python.slice(2)])
    expect(call.cwd).toBe(req.workdir)
    const env = adapter.env(req)
    for (const key of ["HARNESS_SCOPE_FILE", "HARNESS_TASK", "OPENCODE_DISABLE_AUTOUPDATE", "OPENCODE_DISABLE_CLAUDE_CODE"])
      expect(env[key]).toBe(call.env[key] ?? "")
  })

  test("a call that died before any work is an endpoint failure; one that worked and failed is not the provider's", () => {
    const read = (transcript: string, exitCode = 1) => readRun({}, { transcript, exitCode, timedOut: false, model: "a/b-1" })
    expect([read("").failure_kind, read("").errors]).toEqual(["infra", []])
    const worked = read(`${JSON.stringify({ type: "step_start" })}\n${JSON.stringify({ type: "text", part: { text: "partial" } })}\nsegfault`)
    expect([worked.failure_kind, worked.num_turns, worked.final_text, worked.errors]).toEqual([null, 1, "partial", ["segfault"]])
    // A project's own patterns are written for Python and add to the built-in ones.
    expect(readRun({ failure_patterns: { limit: ["(?i)SLOW DOWN"] } }, { transcript: "slow down please", exitCode: 1, timedOut: false, model: "" }).failure_kind).toBe("limit")
    expect(read("not json {", 0).subtype).toBe("success")
  })

  test("model names are judged as gen-harness judged them", () => {
    for (const sample of SAMPLES.filter((item) => item.fn === "model_problem"))
      expect(OpenCodeAdapter.modelProblem(String(sample.name))).toBe(String(sample.result))
  })
})

/** An adapter that answers with the recorded results in order, and the recorded readiness answers. */
function scripted(results: Recorded[], ready: boolean[]): ModelAdapter {
  const queue = [...results]
  const answers = [...ready]
  return {
    name: "opencode",
    planningModel: "",
    version: () => "",
    ensureReady: () => answers.shift() ?? true,
    preflightChecks: () => [],
    describe: () => ({}),
    run: async () => ({ ...structuredClone(queue.shift() ?? results.at(-1)!), duration_s: 0 }),
  }
}

describe("model call samples", () => {
  test.each(CALLS.map((sample, index) => [index, sample.task, sample] as const))(
    "%d %s waits, retries and gives up as gen-harness did",
    async (_index, task, sample) => {
      const seen = { sleeps: [] as number[], logs: [] as Record<string, unknown>[], notes: [] as string[][] }
      const runDir = folder()
      const dryRun = Boolean(sample.dry_run)
      const result = await callModel(
        {
          adapter: scripted(sample.results as Recorded[], sample.ready as boolean[]),
          cfg: sample.cfg as Record<string, unknown>,
          dryRun,
          clock: { now: () => 0, sleep: async (seconds) => void seen.sleeps.push(seconds) },
          log: (event, taskId, fields = {}) => void seen.logs.push({ event, task: taskId, ...fields }),
          notify: (event, message) => void seen.notes.push([event, message]),
        },
        { ...request({ task_id: String(task), run_dir: runDir } as PythonRequest), runDir },
        String(task),
      )
      expect(seen).toEqual({ sleeps: sample.sleeps, logs: sample.logs, notes: sample.notes } as typeof seen)
      expect(withoutDuration(result)).toEqual(sample.result as Recorded)
      expect(unreachable(result, dryRun)).toBe(String(sample.unreachable))
    },
  )
})

describe("opencode adapter", () => {
  // Every run here goes to the evaluation's stand-in, never to an installed OpenCode, which could reach a person's
  // background service or a cloud model.
  function standin(script: Record<string, unknown[]>, settings: Record<string, unknown> = {}) {
    expect(realpathSync(STANDIN)).toContain(path.join("sdd-harness-eval", "standin"))
    const work = folder()
    const scriptFile = path.join(work, "script.yaml")
    writeFileSync(scriptFile, JSON.stringify(script))
    const env = new ExecEnv(
      { sandbox: { env_allow: ["PATH", "HOME"] } },
      { PATH: process.env.PATH, HOME: work, OPENCODE_EVAL_SCRIPT: scriptFile, OPENCODE_EVAL_LOG: path.join(work, "log") },
    )
    const adapter = make(work, { model: { adapter: "opencode", name: "local/eval-model-1" }, adapters: { opencode: { binary: STANDIN, ...settings } } }, env)
    const run = (task: string) =>
      (adapter as OpenCodeAdapter).run(
        {
          taskId: task,
          workdir: work,
          runDir: path.join(work, "runs", task),
          contractPath: path.join(work, "CONTEXT.md"),
          contractText: `# Task ${task}`,
          identityPath: "",
          identityText: "Standing instructions",
          scopeFile: path.join(work, "scope.json"),
          maxTurns: 5,
        },
        0.5,
      )
    return { work, run }
  }

  test("a run reads the CLI's events: turns, text and token use", async () => {
    const subject = standin({ "T-01": [{ write: { "a.txt": "a" }, tokens: { input: 1200, output: 80 } }] })
    const result = await subject.run("T-01")
    expect(withoutDuration(result)).toMatchObject({ exit_code: 0, subtype: "success", num_turns: 1, final_text: "TASK_DONE T-01: scripted", input_tokens: 1200, output_tokens: 80, failure_kind: null })
    expect(readFileSync(path.join(subject.work, "a.txt"), "utf8")).toBe("a")
    expect(readFileSync(path.join(subject.work, "runs", "T-01", "PROMPT.md"), "utf8")).toBe("Standing instructions\n\n---\n\n# Task T-01")
  })

  test("each provider failure is classified; an overflow is the task's", async () => {
    const subject = standin({ L: [{ fail: "limit" }], A: [{ fail: "auth" }], I: [{ fail: "infra" }], O: [{ fail: "overflow" }] })
    const kinds = []
    for (const task of ["L", "A", "I", "O"]) {
      const result = await subject.run(task)
      kinds.push([task, result.subtype, result.failure_kind, result.overflow])
    }
    expect(kinds).toEqual([
      ["L", "error", "limit", false],
      ["A", "error", "auth", false],
      ["I", "error", "infra", false],
      ["O", "error", null, true],
    ])
  })

  test("a run past its time is interrupted, the way Python reports it", async () => {
    const subject = standin({ S: [{ sleep: 5 }] }, { timeout_seconds: 1 })
    const result = await subject.run("S")
    expect([result.exit_code, result.timed_out, result.subtype, result.failure_kind]).toEqual([-2, true, "error", null])
  })

  test("only allowed variables and the CLI's own reach it", () => {
    const env = new ExecEnv({ sandbox: { env_allow: ["PATH"] } }, { PATH: "/bin", OPENCODE_X: "1", GITLAB_TOKEN: "t", MY_KEY: "k" })
    const adapter = make("/", { model: { adapter: "opencode", name: "a/b-1" }, adapters: { opencode: { env_pass: ["MY_*"] } } }, env) as OpenCodeAdapter
    const req = { taskId: "T", workdir: "/", runDir: "/", contractPath: "", contractText: "", identityPath: "", identityText: "", scopeFile: "s", maxTurns: 1 }
    expect(adapter.env(req)).toEqual({
      PATH: "/bin",
      OPENCODE_X: "1",
      MY_KEY: "k",
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_CLAUDE_CODE: "1",
      HARNESS_SCOPE_FILE: "s",
      HARNESS_TASK: "T",
    })
  })

  test("preflight checks the CLI, the pinned version, and makes a smoke call with the run's flags", () => {
    const adapter = make("/", { model: { adapter: "opencode", name: "a/b-1" }, adapters: { opencode: { binary: STANDIN, pinned_version: "0.0.0-eval-standin", smoke_test: true } } })
    const checks = adapter.preflightChecks()
    expect(checks.map((check) => check.name.split(" (")[0])).toEqual(["opencode CLI installed", "opencode CLI is version 0.0.0-eval-standin", "opencode CLI accepts the run flags"])
    for (const check of checks.slice(0, 2)) expect(Bun.spawnSync(["/bin/sh", "-c", check.cmd]).exitCode).toBe(0)
    expect(checks[2]?.cmd).toContain("run --standalone --archived --format json --model a/b-1 --auto")
  })

  test("an unknown adapter is a clear error, and planning uses the build's model unless set", () => {
    expect(() => make("/", { model: { adapter: "codex" } })).toThrow("unknown model.adapter 'codex' (known: opencode, fake)")
    expect(planningChoice({ model: { adapter: "opencode", name: "a/b-1" } })).toEqual({ adapter: "opencode", model: "a/b-1", recommended: "", build_adapter: "opencode", build_model: "a/b-1", same_adapter: true })
    expect(planningChoice({ model: { adapter: "opencode", name: "a/b-1" }, planning: { model: "a/c-2" } }, "a/d-3").model).toBe("a/d-3")
  })
})
