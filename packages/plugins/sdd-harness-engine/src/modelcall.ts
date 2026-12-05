// One model call with the provider's problems handled: a login or usage limit is waited out, an endpoint failure is
// retried with backoff. None of them is the task's fault; when they do not go away the caller gets the failure kind
// back and blocks the task without charging an attempt. Ported from gen-harness modelcall.py.

import type { ModelAdapter, RunRequest, RunResult } from "./adapters/base.js"
import { newResult } from "./adapters/base.js"
import type { Clock } from "./clock.js"
import { AUTH, INFRA, LIMIT, PROVIDER } from "./failures.js"
import * as redact from "./redact.js"
import { isMapping } from "./yaml.js"

/** What a model call needs from the engine. */
export interface Caller {
  readonly adapter: ModelAdapter
  readonly cfg: Record<string, unknown>
  readonly dryRun: boolean
  readonly clock: Clock
  /** Writes a ledger entry. */
  log(event: string, task: string | null, fields?: Record<string, unknown>): void
  notify(event: string, message: string): Promise<void> | void
}

export async function callModel(caller: Caller, req: RunRequest, taskId: string): Promise<RunResult> {
  const infra = isMapping(caller.cfg.infra_retries) ? caller.cfg.infra_retries : { max: 12, base_seconds: 30 }
  const state = { retries: 0, authWaits: 0 }
  const result = { current: newResult(-1) }
  while (state.retries < Number(infra.max)) {
    result.current = await caller.adapter.run(req)
    redactResult(req, result.current)
    const kind = result.current.failure_kind
    if ((kind === AUTH || kind === LIMIT) && !caller.dryRun) {
      state.authWaits += 1
      // Logged in but still refused (no credit, for example): stop waiting.
      if (kind === AUTH && state.authWaits > 3) return result.current
      await wait(caller, kind, taskId)
      continue
    }
    if (kind === INFRA && !caller.dryRun) {
      const delay = Math.min(Number(infra.base_seconds) * 2 ** state.retries, 1800)
      caller.log("infra_retry", taskId, { attempt: state.retries + 1, delay, errors: result.current.errors.slice(-3) })
      await caller.clock.sleep(delay)
      state.retries += 1
      continue
    }
    return result.current
  }
  return result.current
}

/** A reason when the provider, not the task, ended the call; "" otherwise. */
export function unreachable(result: RunResult, dryRun: boolean) {
  if (dryRun || !result.failure_kind || !PROVIDER.has(result.failure_kind)) return ""
  const what = { [AUTH]: "login or credit problem", [LIMIT]: "usage limit", [INFRA]: "endpoint failure" }[result.failure_kind]
  const tail = Array.from(
    result.errors
      .slice(-2)
      .filter((error) => error)
      .join("; "),
  )
    .slice(0, 300)
    .join("")
  return `provider: the model could not do the work (${what}); no attempt was charged${tail ? `\n${tail}` : ""}`
}

/** Nothing that looks like a credential stays in the transcript or in what is recorded of the run. */
function redactResult(req: RunRequest, result: RunResult) {
  redact.folder(req.runDir)
  result.final_text = redact.text(result.final_text || "")
  result.errors = result.errors.map((error) => redact.text(error))
}

async function wait(caller: Caller, kind: string, taskId: string) {
  if (kind === LIMIT) {
    caller.log("usage_limit", taskId)
    await caller.notify("USAGE_LIMIT", "usage limit reached; waiting for it to reset")
    await caller.clock.sleep(Number(caller.cfg.limit_poll_seconds ?? 900))
    return
  }
  caller.log("auth_required", taskId)
  await caller.notify("AUTH_REQUIRED", "the model provider needs a login")
  while (!caller.adapter.ensureReady()) await caller.clock.sleep(Number(caller.cfg.auth_poll_seconds ?? 60))
}
