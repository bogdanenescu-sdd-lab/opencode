// A person reviews what a phase built before the next phase starts (`review.phase_signoff`). Ported from gen-harness
// signoff.py.
//
// Gates decide whether a task is accepted; they do not replace a person reading the result. With the sign-off on, the
// tasks of a phase start only when every earlier phase is finished and signed off. A sign-off is a committed record
// (`<evidence_dir>/PHASE-<n>.signoff.json`) with the person's name and the commit of every task of the phase; when a
// task of the phase is built again later, its commit differs and the phase waits for a new sign-off. The last phase is
// no exception: the run does not report the project as done, and does not tag it complete, before it is signed off.
//
// `sdd-harness signoff PHASE --by NAME`. While a run works, the record goes through the inbox like every other change.

import { readFileSync } from "node:fs"
import path from "node:path"
import type { Task } from "./backlog.js"
import { clean, commitChanges, PlanError } from "./planning.js"
import { pyDumps } from "./pyjson.js"
import { DONE, now, type State } from "./state.js"
import { isMapping } from "./yaml.js"

export function enabled(cfg: Record<string, unknown>) {
  return Boolean(isMapping(cfg.review) && cfg.review.phase_signoff)
}

export function recordPath(cfg: Record<string, unknown>, phase: number) {
  return `${cfg.evidence_dir || "05_verify/output"}/PHASE-${phase}.signoff.json`
}

/** `task -> commit` of the phase when every task of it is done, else undefined. */
function commits(tasks: Record<string, Task>, state: State, phase: number) {
  const members = Object.values(tasks).filter((task) => task.phase === phase)
  if (members.length === 0 || members.some((task) => state.status(task.id) !== DONE)) return undefined
  return Object.fromEntries(members.map((task) => [task.id, String(state.task(task.id).commit || "")]))
}

function record(root: string, cfg: Record<string, unknown>, phase: number): Record<string, unknown> {
  // A record that is missing or not JSON signs nothing off.
  try {
    const data = JSON.parse(readFileSync(path.join(root, recordPath(cfg, phase)), "utf8"))
    return isMapping(data) ? data : {}
  } catch {
    return {}
  }
}

/** Per phase: is it complete, is it signed off (for the commits it has now), by whom. */
export function status(root: string, cfg: Record<string, unknown>, tasks: Record<string, Task>, state: State) {
  return [...new Set(Object.values(tasks).map((task) => task.phase))]
    .sort((a, b) => a - b)
    .map((phase) => {
      const current = commits(tasks, state, phase)
      const signedRecord = record(root, cfg, phase)
      const signed = current !== undefined && JSON.stringify(sorted(signedRecord.tasks)) === JSON.stringify(sorted(current))
      return {
        phase,
        complete: current !== undefined,
        signed,
        by: signed ? String(signedRecord.by ?? "") : "",
        at: signed ? String(signedRecord.at ?? "") : "",
        outdated: Object.keys(signedRecord).length > 0 && current !== undefined && !signed,
      }
    })
}

/** The earliest earlier phase that is not signed off (the task waits for it), or undefined. */
export function blocking(root: string, cfg: Record<string, unknown>, task: Task, tasks: Record<string, Task>, state: State) {
  if (!enabled(cfg)) return undefined
  return status(root, cfg, tasks, state).find((item) => item.phase < task.phase && !item.signed)?.phase
}

/** Phases that are complete and wait for a person. */
export function waiting(root: string, cfg: Record<string, unknown>, tasks: Record<string, Task>, state: State) {
  if (!enabled(cfg)) return []
  return status(root, cfg, tasks, state)
    .filter((item) => item.complete && !item.signed)
    .map((item) => item.phase)
}

export async function sign(root: string, cfg: Record<string, unknown>, state: State, tasks: Record<string, Task>, phase: number, author: string, busy = false) {
  const name = clean(author, "author")
  const current = commits(tasks, state, phase)
  if (!current) throw new PlanError(`phase ${phase} is not finished: a sign-off covers every task of the phase`)
  const text = `${pyDumps({ phase, by: name, at: now(), tasks: current }, { indent: 2, sortKeys: true })}\n`
  const [commit, queued] = await commitChanges(root, cfg, `Sign off phase ${phase}\n\nSigned-off-by: ${name}`, { [recordPath(cfg, phase)]: text }, busy)
  state.log("phase_signed_off", null, { phase, by: name, commit, queued })
  return { phase, queued }
}

/** A mapping with its keys in order, so two equal mappings compare equal however they were written. */
function sorted(value: unknown) {
  return isMapping(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value
}
