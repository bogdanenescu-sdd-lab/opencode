// Background jobs the dashboard may start: the planning stages (`sdd-harness stages`) and the build
// (`sdd-harness run`). Ported from gen-harness jobs.py (HX-15).
//
// A job is the harness's own command line run as a separate process, in a process group of its own, with its output
// in a log file under the state folder. Nothing is done here that the command line cannot do; the run lock still
// guarantees one runner per project. A job keeps running when the dashboard stops, and a dashboard started later finds
// it again through its job file. Stopping signals the group: the run ends the gates and model attempts it started
// (children.ts), and the next run recovers the task.

import { type ChildProcess, spawn } from "node:child_process"
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs"
import path from "node:path"
import { isMapping } from "../yaml.js"

export const NAMES = ["plan", "build"] as const
export type JobName = (typeof NAMES)[number]
const CLI = path.join(import.meta.dir, "..", "cli.ts")

interface JobFile {
  pid?: number
  started?: string
  ended?: string
  exit?: number | null
  dry_run?: boolean
  options?: Record<string, unknown>
}

export class Jobs {
  readonly dir: string
  private readonly children = new Map<string, ChildProcess>()

  constructor(
    readonly root: string,
    stateDir: string,
    readonly configFile: string | undefined = undefined,
    readonly dryRun = false,
  ) {
    this.dir = path.join(root, stateDir, "jobs")
  }

  status(name: string, tail = 60) {
    const info = this.read(name)
    const running = Object.keys(info).length > 0 && this.alive(name, info)
    const log = (() => {
      try {
        return readFileSync(this.paths(name).log, "utf8").slice(-20000).split(/\r\n|\r|\n/).filter((line, index, all) => line !== "" || index < all.length - 1)
      } catch {
        return []
      }
    })()
    return {
      name,
      running,
      started: info.started ?? "",
      ended: info.ended ?? "",
      exit: info.exit ?? null,
      dry_run: Boolean(info.dry_run),
      log: tail === 0 ? [] : log.slice(-tail),
    }
  }

  anyRunning() {
    return NAMES.find((name) => this.status(name, 0).running) ?? ""
  }

  start(name: string, options: Record<string, unknown> = {}) {
    if (!(NAMES as readonly string[]).includes(name)) throw new Error(`unknown job ${name}`)
    mkdirSync(this.dir, { recursive: true })
    const args = this.command(name, options)
    const log = openSync(this.paths(name).log, "w")
    writeSync(log, `$ harness ${args.slice(args.indexOf("--project") + 2).join(" ")}\n`)
    // The installed harness runs on OpenCode's own Bun (BUN_BE_BUN=1 opencode cli.ts), which cli.ts takes out of its
    // environment for the model attempts; the job is the harness again, so it needs it back.
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: this.root,
      stdio: ["ignore", log, log],
      detached: true,
      env: { ...process.env, BUN_BE_BUN: "1" },
    })
    closeSync(log)
    child.unref()
    this.children.set(name, child)
    this.write(name, { pid: child.pid, started: localTime(), dry_run: this.dryRun, options })
    return this.status(name)
  }

  /** Interrupt a job. The harness recovers a stopped task on its next start; nothing half-done is integrated. */
  async stop(name: string) {
    const info = this.read(name)
    if (info.pid && this.alive(name, info)) {
      signal(info.pid, "SIGTERM")
      const child = this.children.get(name)
      if (child !== undefined) {
        const ended = await Promise.race([
          new Promise<boolean>((resolve) => (child.exitCode !== null ? resolve(true) : child.once("exit", () => resolve(true)))),
          Bun.sleep(15_000).then(() => false),
        ])
        if (!ended) signal(info.pid, "SIGKILL")
      }
    }
    return this.status(name)
  }

  private command(name: string, options: Record<string, unknown>) {
    return [
      "--project",
      this.root,
      ...(this.configFile ? ["--config", this.configFile] : []),
      ...(name === "plan"
        ? ["stages", "--first", String(options.from || "requirements"), ...(options.model ? ["--model", String(options.model)] : [])]
        : ["run"]),
      ...(this.dryRun ? ["--dry-run"] : []),
    ]
  }

  private alive(name: string, info: JobFile) {
    const child = this.children.get(name)
    if (child !== undefined) {
      if (child.exitCode === null && child.signalCode === null) return true
      if (info.exit === undefined || info.exit === null) this.write(name, { ...info, exit: child.exitCode ?? -1, ended: localTime() })
      return false
    }
    if (!info.pid || (info.exit !== undefined && info.exit !== null)) return false
    // A job started by an earlier dashboard.
    try {
      process.kill(info.pid, 0)
      return true
    } catch {
      return false
    }
  }

  private read(name: string): JobFile {
    try {
      const data: unknown = JSON.parse(readFileSync(this.paths(name).file, "utf8"))
      return isMapping(data) ? (data as JobFile) : {}
    } catch {
      return {}
    }
  }

  private write(name: string, data: JobFile) {
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(this.paths(name).file, JSON.stringify(data))
  }

  private paths(name: string) {
    return { file: path.join(this.dir, `${name}.json`), log: path.join(this.dir, `${name}.log`) }
  }
}

/** A signal to the job's process group; a group that is gone already is what stopping wants. */
function signal(pid: number, name: NodeJS.Signals) {
  try {
    process.kill(-pid, name)
  } catch {
    // Already ended.
  }
}

/** time.strftime("%Y-%m-%dT%H:%M:%S"): local time, to the second. */
function localTime() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
}
