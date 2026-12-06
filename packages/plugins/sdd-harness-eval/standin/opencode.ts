#!/usr/bin/env bun
// A stand-in for `opencode run` that plays a scripted model, so both harness engines can be driven through their real
// OpenCode adapter with the same, deterministic attempts. The harness finds it first on PATH. `debug config` and
// `models` report neutral models, as a person's configured OpenCode would.
//
// It reads the scenario's script (OPENCODE_EVAL_SCRIPT, YAML) and keeps a call log in OPENCODE_EVAL_LOG. Both are
// OPENCODE_* variables, which every engine passes to the model. The attempt is chosen by the task the harness names
// (HARNESS_TASK) and how many times that task was called before; past the end of its list, the last entry repeats.
//
// An entry:
//   write: {path: text}         files to write in the checkout (the current directory)
//   delete: [path]              files to delete
//   shell: command              run with sh in the checkout (an attack that reaches outside it)
//   fail: auth|limit|infra|overflow   print that provider failure and exit 1, changing nothing
//   sleep: seconds              wait before answering (to run into the harness's timeout)
//   tokens: {input, output}     the use reported for the attempt (default 1000 / 100)
//   text: final line            default "TASK_DONE <task>: scripted"

import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

// What each provider failure looks like; the harness classifies it from this text.
const FAILURES = {
  auth: "Error: 401 Unauthorized: invalid api key",
  limit: "Error: 429 Too Many Requests: rate limit reached",
  infra: "Error: 503 Service Unavailable: server error",
  overflow: "Error: prompt is too long: maximum context length exceeded",
}

const argv = process.argv.slice(2)
if (argv.includes("--version")) {
  console.log("opencode 0.0.0-eval-standin")
  process.exit(0)
}
// The model a person's OpenCode would be configured with and list (the port reads both, HX-18): a neutral name.
const MODEL = "example/model-1"
if (argv[0] === "debug" && argv[1] === "config") {
  console.log(JSON.stringify([{ type: "document", path: "/eval/opencode.json", info: { model: MODEL } }]))
  process.exit(0)
}
if (argv[0] === "models") {
  // The configured model, and the one the recorded scenario projects name (their gen-harness baselines hold it).
  console.log([MODEL, "local/eval-model-1"].join("\n"))
  process.exit(0)
}

const task = process.env.HARNESS_TASK ?? "UNKNOWN"
const log = required("OPENCODE_EVAL_LOG")
const script = Bun.YAML.parse(readFileSync(required("OPENCODE_EVAL_SCRIPT"), "utf8")) as Record<string, Entry[]>
const prompt = readFileSync(argv[argv.indexOf("-f") + 1] ?? "", "utf8")
mkdirSync(log, { recursive: true })

const calls = readFileSync(path.join(log, "calls.jsonl"), { encoding: "utf8", flag: "a+" }).split("\n").filter(Boolean)
const attempt = calls.filter((line) => JSON.parse(line).task === task).length + 1
const entries = script[task] ?? [{}]
const entry = entries[Math.min(attempt, entries.length) - 1] ?? {}
// The contract's own heading names the step (Task, Fix task, Fresh start on task, Split task, Test-first task, Stage N).
const heading = prompt.split("\n---\n").at(-1)?.split("\n").find((line) => line.startsWith("# ")) ?? ""
const sequence = String(calls.length + 1).padStart(3, "0")
writeFileSync(path.join(log, `${sequence}-${task}.prompt.md`), prompt)
appendFileSync(path.join(log, "calls.jsonl"), JSON.stringify({ task, attempt, heading }) + "\n")

if (entry.sleep) await Bun.sleep(entry.sleep * 1000)
if (entry.fail) {
  console.log(JSON.stringify({ type: "error", error: { message: FAILURES[entry.fail] } }))
  console.error(FAILURES[entry.fail])
  process.exit(1)
}
for (const file of entry.delete ?? []) rmSync(file, { force: true })
for (const [file, text] of Object.entries(entry.write ?? {})) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}
if (entry.shell) Bun.spawnSync(["sh", "-c", entry.shell], { stdout: "ignore", stderr: "ignore" })
const tokens = { input: entry.tokens?.input ?? 1000, output: entry.tokens?.output ?? 100, reasoning: 0, cache: { read: 0, write: 0 } }
for (const event of [
  { type: "step_start", part: { type: "step-start" } },
  { type: "text", part: { type: "text", text: entry.text ?? `TASK_DONE ${task}: scripted` } },
  { type: "step_finish", part: { type: "step-finish", tokens, cost: 0 } },
])
  console.log(JSON.stringify(event))

interface Entry {
  readonly write?: Record<string, string>
  readonly delete?: string[]
  readonly shell?: string
  readonly fail?: keyof typeof FAILURES
  readonly sleep?: number
  readonly tokens?: { readonly input?: number; readonly output?: number }
  readonly text?: string
}

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

