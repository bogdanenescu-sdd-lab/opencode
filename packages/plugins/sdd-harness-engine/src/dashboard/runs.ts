// The read model of one task for `sdd-harness ui`: its definition, its state, every attempt with its gates and token
// use, and the files of an attempt (contract, gate report, transcript, hand-over note). Read-only, like readmodel.ts.
// Ported from gen-harness dashboard_runs.py (HX-15).
//
// Only files with a known name inside the task's own run folder are served, so a request cannot reach anything else.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { load, type Task } from "../backlog.js"
import { FIELDS, tokens } from "../costs.js"
import { text as redact } from "../redact.js"
import { define, NAMES } from "../stages.js"
import { State } from "../state.js"
import { isMapping } from "../yaml.js"

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const FILES = ["CONTEXT.md", "PROMPT.md", "gates.txt", "transcript.jsonl", "transcript.txt", "handover.md", "work.patch"]
const MAX_BYTES = 400_000
const DEFINITION = ["id", "title", "kind", "phase", "slice", "goal", "acceptance", "paths", "locked", "deps", "spec", "reqs", "gates", "tests", "topics", "model", "parent", "max_turns"] as const
const STATE = ["status", "attempts", "reason", "last_failure", "history", "commit", "checkpoint", "usage", "flaky", "handover", "updated_at", "spec_sha"]
const HIDDEN = new Set(["prev", "toolchain", "gate_commands"])

type Config = Record<string, unknown>

export async function detail(root: string, cfg: Config, taskId: string) {
  if (!SAFE.test(taskId)) return undefined
  const tasks = await load(root, cfg).catch((): Record<string, Task> => ({}))
  const stage = ["STAGE-1", "STAGE-2", "STAGE-3"].indexOf(taskId)
  const task = tasks[taskId] ?? (stage >= 0 ? define(NAMES[stage] ?? "requirements", root, cfg).task : undefined)
  const state = new State(path.join(root, String(cfg.state_dir)))
  if (task === undefined && !state.has(taskId)) return undefined
  const record: Record<string, unknown> = state.has(taskId) ? state.task(taskId) : {}
  const definition =
    task === undefined
      ? {}
      : {
          ...Object.fromEntries(DEFINITION.map((key) => [key, task[key]])),
          dependants: Object.values(tasks)
            .filter((other) => other.deps.includes(taskId))
            .map((other) => other.id)
            .sort(),
        }
  return {
    task: definition,
    state: Object.fromEntries(STATE.map((key) => [key, record[key] ?? null])),
    attempts: attempts(root, cfg, taskId),
    events: state
      .entries()
      .filter((entry) => entry.task === taskId)
      .slice(-200)
      .map((entry) => Object.fromEntries(Object.entries(entry).filter(([key]) => !HIDDEN.has(key)))),
  }
}

export function attempts(root: string, cfg: Config, taskId: string) {
  const base = runsOf(root, cfg, taskId)
  if (!existsSync(base) || !statSync(base).isDirectory()) return []
  return readdirSync(base)
    .filter((name) => SAFE.test(name) && statSync(path.join(base, name)).isDirectory())
    .map((name) => attempt(path.join(base, name), name))
    .sort((a, b) => a.mtime - b.mtime)
}

/** A file of one attempt. Large files are cut to their last part (a transcript's end is what matters). */
export function readFile(root: string, cfg: Config, taskId: string, run: string, name: string) {
  if (!(SAFE.test(taskId) && SAFE.test(run) && FILES.includes(name))) return undefined
  const file = path.join(runsOf(root, cfg, taskId), run, name)
  const runsRoot = path.join(root, String(cfg.runs_dir))
  if (!existsSync(file) || !existsSync(runsRoot) || !statSync(file).isFile()) return undefined
  if (!realpathSync(file).startsWith(realpathSync(runsRoot) + path.sep)) return undefined
  const size = statSync(file).size
  // Also for runs kept before redaction existed.
  const text = redact(tail(file, size).toString("utf8"))
  return { name, size, truncated: size > MAX_BYTES, text, ...(name.startsWith("transcript") ? { steps: readable(text) } : {}) }
}

/**
 * A transcript of JSON lines as a short list of steps: what the model said, which tools it called, what came back.
 * Lines that are not JSON are kept as plain output. The shapes of several agent CLIs are understood.
 */
export function readable(text: string) {
  const steps = text.split(/\r\n|\r|\n/).flatMap((raw): Step[] => {
    const line = raw.trim()
    if (!line) return []
    if (!line.startsWith("{")) return [{ kind: "output", text: clip(line, 1000) }]
    const event = parseObject(line)
    if (event === undefined) return []
    const message = event.message
    const item = event.item
    const part = event.part
    if (isMapping(message)) return parts(message.content)
    if (isMapping(item)) {
      const body = item.text || item.command || item.aggregated_output || ""
      return body ? [{ kind: String(item.type).includes("message") ? "says" : "calls", text: clip(body, 2000) }] : []
    }
    if (isMapping(part) && (part.text || part.tool))
      return [{ kind: part.text ? "says" : "calls", text: clip(part.text || `${String(part.tool)}  ${clip(part.state ?? "", 400)}`, 2000) }]
    if (event.type === "result") return [{ kind: "end", text: clip(event.result || event.subtype || "", 1000) }]
    if (event.type === "error" || event.error) return [{ kind: "error", text: clip(event.error || event.message || event, 800) }]
    return []
  })
  return steps.slice(-400)
}

interface Step {
  kind: string
  text: string
}

function attempt(folder: string, name: string) {
  const base = { run: name, files: FILES.filter((file) => existsSync(path.join(folder, file))), mtime: statSync(folder).mtimeMs / 1000 }
  const resultFile = path.join(folder, "result.json")
  if (!existsSync(resultFile)) return base
  const data = parseObject(readFileSync(resultFile, "utf8"))
  if (data === undefined) return base
  const run = isMapping(data.run) ? data.run : {}
  const usage = Object.fromEntries(FIELDS.map((field) => [field, Number(run[field] ?? 0) || 0]))
  const gates = Array.isArray(data.gates) ? data.gates.filter(isMapping) : []
  return {
    ...base,
    attempt: data.attempt ?? null,
    mode: data.mode ?? null,
    model: isMapping(data.replay) ? String(data.replay.model ?? "") : "",
    turns: run.num_turns ?? 0,
    duration_s: run.duration_s ?? 0,
    subtype: run.subtype ?? "",
    timed_out: Boolean(run.timed_out),
    overflow: Boolean(run.overflow),
    final_text: Array.from(String(run.final_text ?? "")).slice(0, 600).join(""),
    contract_tokens: data.contract_tokens_est ?? 0,
    usage,
    tokens: tokens(usage),
    gates,
    ok: gates.length > 0 && gates.every((gate) => Boolean(gate.ok)),
  }
}

/** Readable steps of a message's content list, whatever CLI wrote it. */
function parts(content: unknown): Step[] {
  return (Array.isArray(content) ? content : []).filter(isMapping).flatMap((part): Step[] => {
    if (part.type === "text" && part.text) return [{ kind: "says", text: clip(part.text, 2000) }]
    if (part.type === "tool_use") return [{ kind: "calls", text: `${String(part.name ?? "tool")}  ${clip(part.input ?? "", 400)}` }]
    if (part.type === "tool_result") return [{ kind: "result", text: clip(part.content ?? "", 600) }]
    return []
  })
}

/** Text, or JSON written the way Python's json.dumps(ensure_ascii=False) writes it, cut at `limit` characters. */
function clip(value: unknown, limit = 600) {
  const text = typeof value === "string" ? value : pythonJson(value)
  const chars = Array.from(text)
  return chars.length <= limit ? text : `${chars.slice(0, limit).join("")} ...`
}

function pythonJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(", ")}]`
  if (isMapping(value)) return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${pythonJson(item)}`).join(", ")}}`
  return JSON.stringify(value) ?? "null"
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return isMapping(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** The last MAX_BYTES of a file, read without loading the rest. */
function tail(file: string, size: number) {
  const length = Math.min(size, MAX_BYTES)
  const buffer = Buffer.alloc(length)
  const fd = openSync(file, "r")
  try {
    readSync(fd, buffer, 0, length, size - length)
  } finally {
    closeSync(fd)
  }
  return buffer
}

function runsOf(root: string, cfg: Config, taskId: string) {
  return path.join(root, String(cfg.runs_dir), taskId)
}
