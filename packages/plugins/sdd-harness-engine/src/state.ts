// Crash-safe task state and an append-only, hash-chained ledger. Ported from gen-harness state.py.
//
// Several processes may touch the state (a runner and `sdd-harness unblock`). Every save happens under a file lock
// and writes only the records this process changed on top of what is on disk, so one process never overwrites
// another's change to a different task. A second runner is refused by acquireRunLock().
//
// Each ledger entry carries the engine identity and `prev`, the hash of the line before it; verifyChain() reports an
// entry that was edited, removed or inserted. The hash covers the raw line, so a ledger gen-harness started can be
// continued by this engine.

import { createHash } from "node:crypto"
import { appendFileSync, existsSync, fsyncSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs"
import path from "node:path"
import { tryLock, unlock, withLock } from "./lock.js"
import { engineId } from "./version.js"

export const PENDING = "PENDING"
export const RUNNING = "RUNNING"
export const DONE = "DONE"
export const BLOCKED = "BLOCKED"
export const SPLIT = "SPLIT"
export const CI_PENDING = "CI_PENDING"

export type TaskRecord = Record<string, unknown> & { status: string; attempts: number }
interface StateData {
  version: number
  tasks: Record<string, TaskRecord>
}

const NEW = { status: PENDING, attempts: 0, checkpoint: null, commit: null, reason: null }

export class State {
  readonly dir: string
  readonly path: string
  readonly ledgerPath: string
  data: StateData = { version: 1, tasks: {} }
  private dirty = new Set<string>()
  private runLock: number | undefined

  /** Reading creates nothing on disk; the folder appears with the first save or ledger entry. */
  constructor(dir: string) {
    this.dir = dir
    this.path = path.join(dir, "state.json")
    this.ledgerPath = path.join(dir, "ledger.jsonl")
    this.reload()
  }

  acquireRunLock() {
    mkdirSync(this.dir, { recursive: true })
    const fd = tryLock(path.join(this.dir, "run.lock"), String(process.pid))
    if (fd === undefined) return false
    this.runLock = fd
    return true
  }

  releaseRunLock() {
    if (this.runLock === undefined) return
    // An empty file says nobody is running (the dashboard reads it).
    writeFileSync(path.join(this.dir, "run.lock"), "")
    unlock(this.runLock)
    this.runLock = undefined
  }

  /** Process id of the run that holds the project, or 0. Read-only: it never takes the lock. */
  runnerPid() {
    const file = path.join(this.dir, "run.lock")
    const pid = existsSync(file) ? Number.parseInt(readFileSync(file, "utf8").trim() || "0", 10) : 0
    return pid > 0 && alive(pid) ? pid : 0
  }

  /** Re-reads state.json so changes another process made (an unblock, say) are seen; unsaved local changes win. */
  reload() {
    const disk = this.readDisk()
    for (const id of this.dirty) {
      const mine = this.data.tasks[id]
      if (mine) disk.tasks[id] = mine
    }
    this.data = disk
  }

  task(id: string): TaskRecord {
    const found = this.data.tasks[id]
    if (found) return found
    const fresh = { ...NEW }
    this.data.tasks[id] = fresh
    return fresh
  }

  has(id: string) {
    return id in this.data.tasks
  }

  status(id: string) {
    return this.task(id).status
  }

  set(id: string, fields: Record<string, unknown>) {
    Object.assign(this.task(id), fields, { updated_at: now() })
    this.dirty.add(id)
    this.save()
  }

  save() {
    mkdirSync(this.dir, { recursive: true })
    withLock(path.join(this.dir, ".lock"), () => {
      const disk = this.readDisk()
      for (const id of this.dirty) {
        const mine = this.data.tasks[id]
        if (mine) disk.tasks[id] = mine
      }
      const temporary = path.join(this.dir, `.state.${process.pid}.${Date.now()}.json`)
      const fd = openSync(temporary, "w")
      writeSync(fd, stringify(disk, 2))
      fsyncSync(fd)
      closeSync(fd)
      renameSync(temporary, this.path)
      this.dirty.clear()
    })
  }

  /** State records no backlog task owns (removed or renamed after it ran). Stage runs (STAGE-n) are not tasks. */
  orphans(tasks: Record<string, unknown>) {
    return Object.entries(this.data.tasks)
      .filter(([id, record]) => !(id in tasks) && !id.startsWith("STAGE-") && !isNew(record))
      .map(([id]) => id)
      .sort()
  }

  /** Tasks a crash left RUNNING go back to PENDING; the attempt count is kept. */
  recoverRunning() {
    const recovered = Object.entries(this.data.tasks).filter(([, record]) => record.status === RUNNING)
    for (const [id, record] of recovered) {
      record.status = PENDING
      this.dirty.add(id)
    }
    if (recovered.length > 0) this.save()
    return recovered.map(([id]) => id)
  }

  log(event: string, task: string | null = null, fields: Record<string, unknown> = {}) {
    mkdirSync(this.dir, { recursive: true })
    withLock(path.join(this.dir, ".lock"), () => {
      const entry = { ts: now(), event, task, engine: engineId(), ...fields, prev: digest(lastLine(this.ledgerPath)) }
      appendFileSync(this.ledgerPath, `${stringify(entry)}\n`)
    })
  }

  entries(): Record<string, unknown>[] {
    if (!existsSync(this.ledgerPath)) return []
    return readFileSync(this.ledgerPath, "utf8")
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line))
  }

  /** Problems of the ledger's hash chain (empty = intact). Entries without `prev` are accepted only at the start. */
  verifyChain() {
    if (!existsSync(this.ledgerPath)) return []
    const lines = readFileSync(this.ledgerPath, "utf8").split("\n")
    const problems: string[] = []
    let previous = ""
    let chained = false
    lines.forEach((line, index) => {
      if (!line.trim()) return
      const entry = parseLine(line)
      const number = index + 1
      if (entry === undefined) problems.push(`ledger line ${number}: not valid JSON`)
      else if (!("prev" in entry)) {
        if (chained) problems.push(`ledger line ${number}: entry without a chain link after chained entries`)
      } else {
        chained = true
        if (entry.prev !== digest(previous))
          problems.push(`ledger line ${number}: chain broken (the entry before it was changed or removed)`)
      }
      previous = line
    })
    return problems
  }

  private readDisk(): StateData {
    return existsSync(this.path) ? JSON.parse(readFileSync(this.path, "utf8")) : { version: 1, tasks: {} }
  }
}

/** JSON with every object's keys sorted, as gen-harness writes it (sort_keys=True). */
export function stringify(value: unknown, indent?: number) {
  return JSON.stringify(sortKeys(value), null, indent)
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    )
  return value
}

function parseLine(line: string): Record<string, unknown> | undefined {
  // A line that is not JSON is reported, not thrown: the chain check reads files people may have edited.
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

function lastLine(file: string) {
  if (!existsSync(file)) return ""
  return (
    readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim())
      .at(-1) ?? ""
  )
}

export function digest(line: string) {
  return line ? createHash("sha256").update(line, "utf8").digest("hex").slice(0, 24) : ""
}

/** Local time as gen-harness writes it: 2026-12-05T11:31:54+0200. */
export function now(date = new Date()) {
  const pad = (value: number) => String(Math.trunc(Math.abs(value))).padStart(2, "0")
  const offset = -date.getTimezoneOffset()
  const zone = `${offset >= 0 ? "+" : "-"}${pad(offset / 60)}${pad(offset % 60)}`
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${zone}`
}

function isNew(record: TaskRecord) {
  return Object.entries(NEW).every(([key, value]) => record[key] === value) && Object.keys(record).length === Object.keys(NEW).length
}

function alive(pid: number) {
  // process.kill with signal 0 only checks; it throws when the process is gone.
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
