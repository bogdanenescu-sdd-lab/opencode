// The OpenCode CLI adapter: one `opencode run` per attempt, JSON events on stdout. Ported from gen-harness
// adapters/opencode.py and the JSON-CLI base it shares with other CLIs (adapters/jsoncli.py), here the only one.
//
//   opencode run --standalone --archived --format json --model <provider/model> [--auto] [--agent <name>]
//                -f PROMPT.md "<message>"
//
// It runs in the task's checkout. `--standalone` starts a private server for the attempt, so it never reaches the
// person's background service, and `--archived` keeps the attempt's session out of their session list. The prompt
// (identity and contract) is attached as a file and the message only points at it, so its size is not bound by the
// command line. The CLI has no turn limit, so `timeout_seconds` is the bound. Token use and cost come from the
// `step_finish` events.
//
// The attempt runs as the worker agent (worker.ts) unless `agent` names another: its definition is written into the
// run folder and handed to the CLI as OPENCODE_CONFIG, which OpenCode loads as one more layer over the person's own.
//
// adapter config (adapters.opencode): binary, agent, shell, permission_flag, pinned_version, smoke_test, extra_args,
// env_pass (name the key of your provider here), timeout_seconds, failure_patterns.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fixed } from "../costs.js"
import { shellQuote, type ExecEnv } from "../execenv.js"
import { AUTH, INFRA, LIMIT, OVERFLOW } from "../failures.js"
import { pyDumps } from "../pyjson.js"
import { pyRegex } from "../pyregex.js"
import { isMapping } from "../yaml.js"
import { newResult, type PreflightCheck, type RunRequest, type RunResult, runProcess } from "./base.js"
import { WORKER_AGENT, workerConfig } from "./worker.js"

export const MESSAGE =
  "The attached file is your complete contract: standing instructions first, then the task. " +
  "Carry it out exactly and finish with the single line it asks for."
export const SMOKE_PROMPT = "Reply with the single word OK."
const SMOKE_IDENTITY = path.join(import.meta.dir, "smoke-identity.txt")
/** The worker agent's configuration layer, in the run folder. */
export const WORKER_FILE = "opencode.worker.json"

/** Built-in failure patterns per kind; `failure_patterns` adds to them. */
export const PATTERNS: Record<string, string[]> = {
  [AUTH]: ["unauthorized", "401\\b", "invalid.{0,20}api key", "authentication", "opencode auth login", "no credentials", "credit balance"],
  [LIMIT]: ["usage limit", "rate limit", "429\\b", "quota", "too many requests"],
  [OVERFLOW]: ["context window", "context length", "maximum context", "too many tokens", "prompt is too long"],
  [INFRA]: ["connection (reset|refused|closed)", "timed? ?out", "\\b50[0234]\\b", "server error", "overloaded", "ECONNRESET", "fetch failed"],
}

export class OpenCodeAdapter {
  readonly name = "opencode"
  readonly planningModel = ""
  execenv?: ExecEnv

  constructor(
    readonly cfg: Record<string, unknown>,
    readonly modelCfg: Record<string, unknown>,
  ) {}

  /**
   * Why `name` is not a model identifier as OpenCode writes it ("" = fine). Whether OpenCode has the model is asked in
   * preflight (`modelChecks`); the engine itself knows no model (sdd-harness/BACKLOG.md, HX-18).
   */
  static modelProblem(name: string) {
    if (!name.trim()) return "a model name is required"
    if (!name.includes("/")) return `'${name}' must be written <provider>/<model>, as \`opencode models\` lists it`
    return ""
  }


  get binary() {
    return String(this.cfg.binary || "opencode")
  }

  modelName(req: RunRequest) {
    return req.model || String(this.modelCfg.name ?? "")
  }

  argv(req: RunRequest, promptFile: string) {
    const flag = this.cfg.permission_flag === undefined ? "--auto" : String(this.cfg.permission_flag)
    const agent = this.agent
    return [
      this.binary,
      "run",
      "--standalone",
      "--archived",
      "--format",
      "json",
      "--model",
      this.modelName(req),
      ...(flag ? [flag] : []),
      ...(agent ? ["--agent", agent] : []),
      ...strings(this.cfg.extra_args),
      "-f",
      promptFile,
      MESSAGE,
    ]
  }

  get agent() {
    return String(this.cfg.agent ?? "")
  }

  /**
   * The CLI's environment: the allowed variables, its own OPENCODE_* and `env_pass`, the task's, and for the worker
   * agent the configuration layer that defines it (`workerFile`).
   */
  env(req: RunRequest, workerFile = path.join(req.runDir, WORKER_FILE)): Record<string, string> {
    const allow = ["OPENCODE_*", ...strings(this.cfg.env_pass)]
    const base = this.execenv ? this.execenv.env(allow) : definedEnv()
    // No self-update in the middle of a run; the contract is the only instruction source.
    return {
      ...base,
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_CLAUDE_CODE: "1",
      ...(this.agent === WORKER_AGENT ? { OPENCODE_CONFIG: workerFile } : {}),
      HARNESS_SCOPE_FILE: req.scopeFile,
      HARNESS_TASK: req.taskId,
    }
  }

  /** Writes the worker agent's configuration layer when the attempt uses it. */
  writeWorker(file: string) {
    if (this.agent === WORKER_AGENT) writeFileSync(file, `${JSON.stringify(workerConfig(strings(this.cfg.shell)), null, 2)}\n`)
  }

  version() {
    // A CLI that is missing or broken has no version; preflight reports it.
    try {
      const out = Bun.spawnSync([this.binary, "--version"], { timeout: 30_000 })
      const lines = (out.stdout.toString() + out.stderr.toString()).trim().split("\n")
      return lines[0]?.trim() ?? ""
    } catch {
      return ""
    }
  }

  ensureReady() {
    return true
  }

  describe() {
    return { adapter: this.name, adapter_version: this.version(), model: String(this.modelCfg.name ?? "") }
  }

  /**
   * The CLI check also asks OpenCode for every model the project names (`opencode models`), so a missing one stops
   * the run before it starts (HX-18). Providers that plugins add, such as a local model server, can take a few seconds
   * to appear, so each lookup asks again for up to 30 s.
   */
  preflightChecks(models: readonly string[] = []): PreflightCheck[] {
    const binary = shellQuote(this.binary)
    const pin = String(this.cfg.pinned_version ?? "")
    const named = [...new Set(models)]
    const lookups = named.map(
      (name) =>
        `(for i in 1 2 3 4 5 6 7 8 9 10; do ${binary} models --standalone 2>/dev/null | grep -qxF ${shellQuote(name)} && exit 0; sleep 3; done; ` +
        `echo ${shellQuote(`${name} is not in the list of opencode models: check the name and the provider's credentials`)}; exit 1)`,
    )
    const req: RunRequest = { taskId: "MODELS", workdir: ".", runDir: ".", contractPath: "", contractText: "", identityPath: "", identityText: "", scopeFile: "", maxTurns: 1 }
    return [
      named.length === 0
        ? { name: `${this.name} CLI installed`, cmd: `${binary} --version` }
        : {
            name: `${this.name} CLI installed and has the model${named.length === 1 ? "" : "s"} ${named.join(", ")} (opencode models)`,
            cmd: [`${binary} --version`, ...lookups].join(" && "),
            env: this.env(req, path.join(tmpdir(), `sdd-harness-models-${process.pid}.json`)),
          },
      ...(pin
        ? [
            {
              name: `${this.name} CLI is version ${pin} (adapters.${this.name}.pinned_version)`,
              cmd: `${binary} --version 2>&1 | grep -qF ${shellQuote(pin)}`,
            },
          ]
        : []),
      // The worker agent comes with every run; another one must exist in OpenCode, or every attempt would fail.
      ...(this.agent && this.agent !== WORKER_AGENT
        ? [
            {
              name: `OpenCode has the agent '${this.agent}' (adapters.${this.name}.agent)`,
              cmd: `${binary} debug agents --standalone | grep -qF ${shellQuote(`"id": "${this.agent}"`)}`,
            },
          ]
        : []),
      ...(this.cfg.smoke_test ? [this.smokeCheck()] : []),
    ]
  }

  /** One tiny real call with the flags of a run, so an unsupported flag fails in preflight, not mid-backlog. */
  smokeCheck(): PreflightCheck {
    const req: RunRequest = {
      taskId: "SMOKE",
      workdir: ".",
      runDir: ".",
      contractPath: SMOKE_IDENTITY,
      contractText: SMOKE_PROMPT,
      identityPath: "",
      identityText: "",
      scopeFile: "",
      maxTurns: 1,
    }
    const workerFile = path.join(tmpdir(), `sdd-harness-smoke-${process.pid}.json`)
    this.writeWorker(workerFile)
    return {
      name: `${this.name} CLI accepts the run flags (smoke call)`,
      cmd: `${this.argv(req, SMOKE_IDENTITY).map(shellQuote).join(" ")} >/dev/null`,
      env: this.env(req, workerFile),
    }
  }

  async run(req: RunRequest, graceSeconds?: number) {
    mkdirSync(req.runDir, { recursive: true })
    // Identity and contract: exactly what the model reads.
    const prompt = req.identityText ? `${req.identityText.trimEnd()}\n\n---\n\n${req.contractText}` : req.contractText
    const promptFile = path.join(req.runDir, "PROMPT.md")
    writeFileSync(promptFile, prompt)
    this.writeWorker(path.join(req.runDir, WORKER_FILE))
    const transcript = path.join(req.runDir, "transcript.jsonl")
    const argv = this.argv(req, promptFile)
    const wrapped = this.execenv?.wraps("model") ? this.execenv.wrap(argv.map(shellQuote).join(" "), req.workdir, "model") : argv
    const done = await runProcess({
      cmd: wrapped,
      cwd: req.workdir,
      env: this.env(req),
      outPath: transcript,
      timeoutSeconds: Number(this.cfg.timeout_seconds ?? 2700),
      graceSeconds,
    })
    const result = readRun(this.cfg, {
      transcript: readFileSync(transcript, "utf8"),
      exitCode: done.code,
      timedOut: done.timedOut,
      model: this.modelName(req),
    })
    result.duration_s = done.durationS
    return result
  }
}

/** The result of a finished `opencode run`: what its transcript says, with a failed call classified. */
export function readRun(
  cfg: Record<string, unknown>,
  run: { readonly transcript: string; readonly exitCode: number; readonly timedOut: boolean; readonly model: string },
): RunResult {
  const result = newResult(run.exitCode, { timed_out: run.timedOut, model: run.model })
  const lines = run.transcript.split("\n").map((line) => line.trim()).filter(Boolean)
  const events = lines.flatMap((line) => (line.startsWith("{") ? parsed(line) : []))
  result.errors.push(...lines.filter((line) => !(line.startsWith("{") && parsed(line).length > 0)).map((line) => cut(line, 300)).slice(-20))
  readEvents(events, result)
  result.final_text = cut(result.final_text, 2000)
  const failed = run.exitCode !== 0 || result.subtype === "error"
  result.subtype = failed || run.timedOut ? "error" : "success"
  if (failed) classify(cfg, result)
  return result
}

function readEvents(events: Record<string, unknown>[], result: RunResult) {
  // The final text is what the last step said.
  const text: string[] = []
  for (const event of events) {
    const kind = event.type ?? ""
    const part = isMapping(event.part) ? event.part : {}
    if (kind === "step_start") {
      result.num_turns += 1
      text.length = 0
      continue
    }
    if (kind === "text") {
      text.push(String(part.text || event.text || ""))
      continue
    }
    if (kind === "step_finish") {
      const tokens = mapping(part.tokens || event.tokens)
      const cache = mapping(tokens.cache)
      result.input_tokens += int(tokens.input)
      result.output_tokens += int(tokens.output) + int(tokens.reasoning)
      result.cache_read_tokens += int(cache.read)
      result.cache_write_tokens += int(cache.write)
      const cost = Number(part.cost || event.cost || 0)
      if (Number.isFinite(cost)) result.cost_usd = Number(fixed(result.cost_usd + cost, 6))
      continue
    }
    if (kind === "error") {
      result.subtype = "error"
      result.errors.push(cut(messageOf(event.error || event), 300))
    }
  }
  result.final_text = text.join("").trim()
}

function classify(cfg: Record<string, unknown>, result: RunResult) {
  const text = result.errors.slice(-10).join("\n")
  const own = isMapping(cfg.failure_patterns) ? cfg.failure_patterns : {}
  const found = (kind: string) => [...(PATTERNS[kind] ?? []), ...strings(own[kind])].some((pattern) => pyRegex(pattern, "i").test(text))
  result.failure_kind = [AUTH, LIMIT, INFRA].find(found) ?? null
  result.overflow = found(OVERFLOW)
  // Too big for one attempt is the task's problem, not the provider's.
  if (result.overflow) result.failure_kind = null
  // The call died before doing any work.
  else if (result.failure_kind === null && result.num_turns === 0 && !result.final_text && !result.timed_out) result.failure_kind = INFRA
}

/** The readable text of an error payload, whatever its nesting. */
export function messageOf(value: unknown): string {
  if (typeof value === "string") return value
  if (isMapping(value)) {
    for (const key of ["message", "error", "data", "name"]) {
      if (!(key in value)) continue
      const found = messageOf(value[key])
      if (found) return found
    }
    return cut(pyDumps(value), 300)
  }
  return value === null || value === undefined ? "" : String(value)
}

/** The first `size` characters, counted as Python counts them (code points). */
function cut(text: string, size: number) {
  return Array.from(text).slice(0, size).join("")
}

function parsed(line: string): Record<string, unknown>[] {
  // A line that only looks like JSON is kept as plain output.
  try {
    const value = JSON.parse(line)
    return isMapping(value) ? [value] : []
  } catch {
    return []
  }
}

function mapping(value: unknown) {
  return isMapping(value) ? value : {}
}

function int(value: unknown) {
  return Math.trunc(Number(value || 0)) || 0
}

function strings(value: unknown) {
  return Array.isArray(value) ? value.map(String) : []
}

function definedEnv() {
  return Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
}
