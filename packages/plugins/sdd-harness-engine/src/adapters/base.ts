// The model port. An adapter turns one RunRequest into a finished attempt in `workdir`; it never decides whether the
// work is good (the gates do) and never touches harness state. Ported from gen-harness adapters/base.py.
//
// Failure kinds an adapter may report (failures.ts): AUTH, LIMIT, INFRA, or none; an overflow has its own flag.

import { forget, track } from "../children.js"
import { spawn } from "node:child_process"
import { closeSync, openSync } from "node:fs"
import { constants } from "node:os"
import type { ExecEnv } from "../execenv.js"

export interface RunRequest {
  readonly taskId: string
  /** the isolated checkout the model works in */
  readonly workdir: string
  /** where the contract, inputs and transcript of this attempt live (outside the checkout) */
  readonly runDir: string
  /** CONTEXT.md of this attempt */
  readonly contractPath: string
  readonly contractText: string
  /** AGENTS.md rendered from the engine template and the project rules */
  readonly identityPath: string
  readonly identityText: string
  readonly scopeFile: string
  readonly maxTurns: number
  /** the model of this attempt (a ladder step or the task may name one); "" = the configured one */
  readonly model?: string
  /** the spending cap of this attempt when the adapter supports one; 0 = none */
  readonly budgetUsd?: number
}

/** What a run did. The field names are the ones the run records (result.json) and the ledger use. */
export interface RunResult {
  exit_code: number
  subtype: string
  num_turns: number
  duration_s: number
  overflow: boolean
  timed_out: boolean
  final_text: string
  errors: string[]
  /** failures.AUTH | LIMIT | INFRA, else null; an overflow has its own flag */
  failure_kind: string | null
  /** the model that actually ran */
  model: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  cost_usd: number
}

export function newResult(exitCode: number, fields: Partial<RunResult> = {}): RunResult {
  return {
    exit_code: exitCode,
    subtype: "unknown",
    num_turns: 0,
    duration_s: 0,
    overflow: false,
    timed_out: false,
    final_text: "",
    errors: [],
    failure_kind: null,
    model: "",
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_usd: 0,
    ...fields,
  }
}

export interface PreflightCheck {
  readonly name: string
  readonly cmd: string
  readonly optional?: boolean
  readonly env?: Record<string, string>
}

export interface ModelAdapter {
  readonly name: string
  /** the most capable model of this CLI, used for the planning stages unless configured; "" = none */
  readonly planningModel: string
  /** the execution port (environment allow-list, sandbox); undefined = this process's environment */
  execenv?: ExecEnv
  version(): string
  /** True when the model can be called (logged in, binary present). Called before a run and while waiting. */
  ensureReady(): boolean
  /** Extra preflight checks this adapter needs, e.g. its CLI is installed. */
  preflightChecks(): PreflightCheck[]
  describe(): Record<string, string>
  run(req: RunRequest): Promise<RunResult>
}

/**
 * Runs a command in its own process group, stdout and stderr to `outPath` in the order written. On a timeout the group
 * gets SIGINT, then SIGKILL after `graceSeconds`. A process ended by a signal reports minus the signal's number, as
 * Python's subprocess does.
 */
export function runProcess(input: {
  readonly cmd: readonly string[] | string
  readonly cwd: string
  readonly env: Record<string, string>
  readonly stdin?: string
  readonly outPath: string
  readonly timeoutSeconds: number
  readonly graceSeconds?: number
}) {
  const start = performance.now()
  const out = openSync(input.outPath, "w")
  const [file, ...args] = typeof input.cmd === "string" ? ["/bin/sh", "-c", input.cmd] : input.cmd
  return new Promise<{ code: number; timedOut: boolean; durationS: number }>((resolve) => {
    const child = spawn(file ?? "", args, {
      cwd: input.cwd,
      env: input.env,
      detached: true,
      stdio: [input.stdin === undefined ? "ignore" : "pipe", out, out],
    })
    track(child.pid)
    if (input.stdin !== undefined) child.stdin?.end(input.stdin)
    const state = { timedOut: false, kill: undefined as ReturnType<typeof setTimeout> | undefined }
    const timer = setTimeout(() => {
      state.timedOut = true
      signalGroup(child.pid, "SIGINT")
      state.kill = setTimeout(() => signalGroup(child.pid, "SIGKILL"), (input.graceSeconds ?? 30) * 1000)
    }, input.timeoutSeconds * 1000)
    const done = (code: number) => {
      forget(child.pid)
      clearTimeout(timer)
      clearTimeout(state.kill)
      closeSync(out)
      resolve({ code, timedOut: state.timedOut, durationS: Math.round((performance.now() - start) / 100) / 10 })
    }
    child.on("error", () => done(127))
    child.on("close", (code, signal) => done(code ?? (signal ? -(constants.signals[signal] ?? 0) : 0)))
  })
}

function signalGroup(pid: number | undefined, signal: NodeJS.Signals) {
  if (!pid) return
  // The group may have ended already; that is the outcome wanted.
  try {
    process.kill(-pid, signal)
  } catch {
    return
  }
}
