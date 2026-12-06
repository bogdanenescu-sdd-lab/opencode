// The execution port: every command the harness runs for a task (gates, preflight checks, the model) gets its
// environment and its optional sandbox from here. Ported from gen-harness execenv.py.
//
//   sandbox.env_allow   names or globs of environment variables passed on; everything else is dropped, so a token
//                       in the runner's shell never reaches a gate or a model. `["*"]` passes everything.
//   sandbox.env_set     variables added on top.
//   sandbox.command     optional wrapper (a container, an OS sandbox): {cmd} (the shell-quoted command), {workdir},
//                       {home}. Empty = run directly.
//   sandbox.preset      a ready-made OS sandbox instead of a command (confine.ts), with sandbox.write_paths,
//                       sandbox.network and sandbox.read_deny.
//   sandbox.apply_to    which commands are wrapped: `gates`, `model`.
//
// Commands run in their own process group; on a timeout the whole group is killed, so no build tool is left behind.

import { forget, track } from "./children.js"
import { spawn } from "node:child_process"
import { homedir } from "node:os"
import { command as confined, resolve } from "./confine.js"
import { fnmatch } from "./glob.js"
import { isMapping } from "./yaml.js"

export const TIMEOUT_CODE = 124
export const TIMEOUT_TEXT = "TIMEOUT after"

export interface Completed {
  readonly returncode: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * Runs a shell command in its own process group with exactly `env`. A timeout kills the group and gives exit code 124
 * with `TIMEOUT after <n>s` on stderr.
 */
export function runCommand(cmd: string, cwd: string, timeoutSeconds: number, env: Record<string, string>) {
  return new Promise<Completed>((resolve) => {
    const child = spawn("/bin/sh", ["-c", cmd], { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] })
    track(child.pid)
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk))
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      killGroup(child.pid)
    }, timeoutSeconds * 1000)
    child.on("close", (code, signal) => {
      forget(child.pid)
      clearTimeout(timer)
      const out = Buffer.concat(stdout).toString("utf8")
      if (timedOut) resolve({ returncode: TIMEOUT_CODE, stdout: out, stderr: `${TIMEOUT_TEXT} ${Math.trunc(timeoutSeconds)}s` })
      else resolve({ returncode: code ?? (signal ? -1 : 0), stdout: out, stderr: Buffer.concat(stderr).toString("utf8") })
    })
  })
}

/** Terminates the process group, then kills what is left after a grace period. */
function killGroup(pid: number | undefined, graceSeconds = 5) {
  if (!pid) return
  const signal = (name: NodeJS.Signals) => {
    // The group may be gone already; that is the outcome we want.
    try {
      process.kill(-pid, name)
      return true
    } catch {
      return false
    }
  }
  if (signal("SIGTERM")) setTimeout(() => signal("SIGKILL"), graceSeconds * 1000).unref()
}

export function timedOut(proc: Completed) {
  return proc.returncode === TIMEOUT_CODE && proc.stderr.startsWith(TIMEOUT_TEXT)
}

export class ExecEnv {
  readonly allow: string[]
  readonly envSet: Record<string, string>
  readonly command: string
  readonly preset: string
  readonly applyTo: Set<string>
  readonly writePaths: string[]
  readonly network: boolean
  readonly readDeny: string[]

  constructor(
    cfg: Record<string, unknown> = {},
    readonly baseEnv: Record<string, string | undefined> = process.env,
    readonly project = "",
  ) {
    const sandbox = isMapping(cfg.sandbox) ? cfg.sandbox : {}
    this.allow = Array.isArray(sandbox.env_allow) ? sandbox.env_allow.map(String) : ["*"]
    this.envSet = Object.fromEntries(Object.entries(isMapping(sandbox.env_set) ? sandbox.env_set : {}).map(([key, value]) => [key, String(value)]))
    this.command = String(sandbox.command ?? "")
    this.preset = this.command ? "" : String(sandbox.preset ?? "")
    this.applyTo = new Set(Array.isArray(sandbox.apply_to) ? sandbox.apply_to.map(String) : ["gates"])
    this.writePaths = Array.isArray(sandbox.write_paths) ? sandbox.write_paths.map(String) : []
    this.network = sandbox.network === undefined ? true : Boolean(sandbox.network)
    this.readDeny = Array.isArray(sandbox.read_deny) ? sandbox.read_deny.map(String) : []
  }

  /** No filtering and no sandbox (unit tests, tools that build a Gates object by hand). */
  static passthrough() {
    return new ExecEnv({})
  }

  env(extraAllow: string[] = [], extra: Record<string, string> = {}) {
    const patterns = [...this.allow, ...extraAllow]
    const passed = Object.entries(this.baseEnv).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && patterns.some((pattern) => fnmatch(entry[0], pattern)),
    )
    return { ...Object.fromEntries(passed), ...this.envSet, ...extra }
  }

  wraps(target: string) {
    return Boolean(this.command || this.preset) && this.applyTo.has(target)
  }

  wrap(cmd: string, cwd: string, target = "gates") {
    if (!this.wraps(target)) return cmd
    if (!this.command) return confined(this.preset, cmd, cwd, this.writePaths, this.network, this.readDeny, this.project)
    return pyFormat(this.command, { cmd: shellQuote(cmd), workdir: shellQuote(cwd), home: shellQuote(homedir()) })
  }

  describe() {
    if (this.preset) return `preset ${resolve(this.preset)} for ${[...this.applyTo].sort().join("+")}${this.network ? "" : ", no network"}`
    return this.command || "none"
  }

  run(cmd: string, cwd: string, timeoutSeconds: number, extra: Record<string, string> = {}, target = "gates") {
    return runCommand(this.wrap(cmd, cwd, target), cwd, timeoutSeconds, this.env([], extra))
  }
}

/** Python's shlex.quote. */
export function shellQuote(text: string) {
  if (!text) return "''"
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\"'\"'")}'`
}

/** Python's str.format with named fields: {name} is replaced, {{ and }} are literal braces, an unknown field fails. */
export function pyFormat(template: string, values: Record<string, string>) {
  return template.replace(/\{\{|\}\}|\{([^{}]*)\}/g, (whole, name: string | undefined) => {
    if (whole === "{{") return "{"
    if (whole === "}}") return "}"
    const key = name ?? ""
    if (!(key in values)) throw new FormatError(`unknown placeholder {${key}}`)
    return values[key] ?? ""
  })
}

export class FormatError extends Error {}
