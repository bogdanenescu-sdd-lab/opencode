// Failure taxonomy. Only a TASK failure, a gate TIMEOUT and a context OVERFLOW are the task's fault and cost a ladder
// step; everything else is waited out or retried without charging an attempt. Ported from gen-harness failures.py.

export const TASK = "task" // the work is wrong: a gate failed on the code
export const TIMEOUT = "timeout" // a gate ran out of time (a hanging test or an endless loop); charged, recorded apart
export const ENV = "env" // the environment is broken: a required service is down, a port refused, a disk is full
export const INFRA = "infra" // the model endpoint failed before doing any work (network, 5xx)
export const AUTH = "auth" // a login or credit problem of the model provider
export const LIMIT = "limit" // a usage limit of the model provider; resets with time
export const OVERFLOW = "overflow" // the model ran out of context: the task is too big for one attempt

export const CHARGED = new Set([TASK, TIMEOUT, OVERFLOW])
export const PROVIDER = new Set([INFRA, AUTH, LIMIT])

/** The first pattern (a case-insensitive regex) found in `text`, else undefined. */
export function matches(text: string, patterns: Iterable<string>) {
  return [...patterns].find((pattern) => new RegExp(pattern, "i").test(text || ""))
}
