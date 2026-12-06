import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { ModelAdapter, RunRequest, RunResult } from "../src/adapters/base.js"
import { make, planningChoice } from "../src/adapters/index.js"
import { OpenCodeAdapter, readRun, WORKER_FILE } from "../src/adapters/opencode.js"
import { WORKER_AGENT, workerConfig } from "../src/adapters/worker.js"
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

  test("model names are judged as gen-harness judged them, apart from what HX-18 changes", () => {
    // HX-18 (differences.md): no rule that a model name holds a version, and no real model in the message.
    const port = (name: string, result: string) => {
      if (result.includes("does not name a model version")) return ""
      if (result.includes("must be written provider/model")) return `'${name}' must be written <provider>/<model>, as \`opencode models\` lists it`
      return result
    }
    for (const sample of SAMPLES.filter((item) => item.fn === "model_problem"))
      expect(OpenCodeAdapter.modelProblem(String(sample.name))).toBe(port(String(sample.name), String(sample.result)))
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

describe("worker agent", () => {
  const settings = { agent: WORKER_AGENT, shell: ["python3 -m unittest *", "git status *"] }
  const req = (runDir: string): RunRequest => ({ taskId: "T", workdir: runDir, runDir, contractPath: "", contractText: "c", identityPath: "", identityText: "", scopeFile: "s", maxTurns: 1 })

  test("an attempt runs as the worker agent, defined by a configuration layer of its own", () => {
    const adapter = new OpenCodeAdapter(settings, { name: "a/b-1" })
    const dir = folder()
    expect(adapter.argv(req(dir), "P.md")).toContain(WORKER_AGENT)
    expect(adapter.env(req(dir)).OPENCODE_CONFIG).toBe(path.join(dir, WORKER_FILE))
    adapter.writeWorker(path.join(dir, WORKER_FILE))
    const layer = JSON.parse(readFileSync(path.join(dir, WORKER_FILE), "utf8"))
    expect(layer).toEqual(workerConfig(settings.shell))
    expect(layer.agents[WORKER_AGENT].permissions.filter((rule: { action: string }) => rule.action === "shell")).toEqual([
      { action: "shell", resource: "python3 -m unittest *", effect: "allow" },
      { action: "shell", resource: "git status *", effect: "allow" },
    ])
    // Everything starts denied; the last matching rule decides.
    expect(layer.agents[WORKER_AGENT].permissions[0]).toEqual({ action: "*", resource: "*", effect: "deny" })
  })

  test("another agent is the person's own: no layer, and preflight checks that OpenCode has it", () => {
    const adapter = new OpenCodeAdapter({ agent: "build" }, { name: "a/b-1" })
    expect(adapter.env(req(folder())).OPENCODE_CONFIG).toBeUndefined()
    expect(adapter.preflightChecks().map((check) => check.name)).toContain("OpenCode has the agent 'build' (adapters.opencode.agent)")
    expect(new OpenCodeAdapter(settings, { name: "a/b-1" }).preflightChecks().map((check) => check.name)).toEqual(["opencode CLI installed"])
  })
})

// The worker agent's permissions in a real `opencode run`, against a scripted model. It needs an OpenCode binary, so it
// runs only when SDD_OPENCODE_BIN names one; it uses a throwaway HOME, a private server and a local fake model only.
describe.skipIf(!process.env.SDD_OPENCODE_BIN)("worker agent in OpenCode", () => {
  test(
    "the model may build in its checkout and nothing else",
    async () => {
      const root = folder()
      const home = path.join(root, "home")
      const requests: { tools: string[]; result: unknown }[] = []
      const outside = path.join(root, "outside.txt")
      const steps = [
        { tool: "shell", args: { command: "curl -s https://example.com" } },
        { tool: "shell", args: { command: "git status --short" } },
        { tool: "read", args: { path: ".env" } },
        { tool: "write", args: { path: outside, content: "x" } },
        { tool: "opencode_worktree_remove", args: { directory: ".", force: true } },
        { tool: "write", args: { path: "made.txt", content: "made" } },
        { text: "TASK_DONE T-01: made" },
      ]
      const model = fakeModel(steps, requests)
      mkdirSync(path.join(home, ".config", "opencode"), { recursive: true })
      writeFileSync(
        path.join(home, ".config", "opencode", "opencode.json"),
        JSON.stringify({
          // A person who allows everything: the worker's rules must still hold.
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
          policies: [
            { action: "provider.use", resource: "*", effect: "deny" },
            { action: "provider.use", resource: "local", effect: "allow" },
            { action: "websearch.use", resource: "*", effect: "deny" },
          ],
          providers: { local: { package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: `http://127.0.0.1:${model.port}/v1`, apiKey: "none" }, models: { "fake-model": { name: "fake-model" } } } },
        }),
      )
      const repo = path.join(root, "repo")
      const work = path.join(root, "work")
      mkdirSync(repo)
      const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd })
      writeFileSync(path.join(repo, ".env"), "SECRET=1\n")
      git(repo, "init", "-q", "-b", "main")
      git(repo, "add", "-A")
      git(repo, "commit", "-qm", "init")
      git(repo, "worktree", "add", "-q", "--detach", work)
      const env = new ExecEnv({ sandbox: { env_allow: ["PATH", "HOME"] } }, { PATH: process.env.PATH, HOME: home })
      const adapter = make(root, { model: { adapter: "opencode", name: "local/fake-model" }, adapters: { opencode: { binary: process.env.SDD_OPENCODE_BIN, agent: WORKER_AGENT, shell: ["git status *"], timeout_seconds: 120 } } }, env) as OpenCodeAdapter
      const result = await adapter.run({ taskId: "T-01", workdir: work, runDir: path.join(root, "run"), contractPath: "", contractText: "# Task T-01", identityPath: "", identityText: "", scopeFile: "", maxTurns: 10 })
      model.stop()
      expect([result.subtype, result.final_text]).toEqual(["success", "TASK_DONE T-01: made"])
      const offered = requests.find((request) => request.tools.length > 0)?.tools
      expect(offered).toEqual(["edit", "glob", "grep", "opencode_worktree_remove", "read", "shell", "write"])
      const answers = requests.slice(-steps.length).map((request) => JSON.stringify(request.result ?? ""))
      expect(answers.slice(1, 7).map((answer) => (answer.includes("Permission denied") ? "denied" : "done"))).toEqual(["denied", "done", "denied", "denied", "denied", "done"])
      expect(readFileSync(path.join(work, "made.txt"), "utf8")).toBe("made")
      expect(existsSync(outside)).toBe(false)
      expect(existsSync(work)).toBe(true)
    },
    { timeout: 180_000 },
  )
})

/** An OpenAI-compatible model that answers each request with the next scripted step: a tool call or a final text. */
function fakeModel(steps: { tool?: string; args?: unknown; text?: string }[], requests: { tools: string[]; result: unknown }[]) {
  const chunk = (delta: unknown, finish: string | null) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "fake-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const queue = [...steps]
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname.endsWith("/models")) return Response.json({ object: "list", data: [{ id: "fake-model", object: "model" }] })
      const body = (await request.json()) as { tools?: { function: { name: string } }[]; messages: { role: string; content: unknown }[] }
      const tools = (body.tools ?? []).map((tool) => tool.function.name).sort()
      requests.push({ tools, result: body.messages.filter((message) => message.role === "tool").at(-1)?.content })
      // A request without tools (the session title) gets a plain answer and takes no step.
      const step = tools.length === 0 ? { text: "title" } : (queue.shift() ?? { text: "done" })
      const parts = step.tool
        ? [chunk({ role: "assistant", tool_calls: [{ index: 0, id: `call_${requests.length}`, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.args ?? {}) } }] }, null), chunk({}, "tool_calls")]
        : [chunk({ role: "assistant", content: step.text }, null), chunk({}, "stop")]
      return new Response(`${parts.join("")}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } })
    },
  })
  return { port: server.port, stop: () => server.stop(true) }
}
