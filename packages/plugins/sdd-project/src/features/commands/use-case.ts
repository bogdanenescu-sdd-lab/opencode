// What a slash command does with what was typed (parse.ts): run the project tool and reply with its output, start it
// in the background, stop what runs, or check the setup.

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import type { ProjectCli } from "../../shared/cli.js"
import type { Parsed } from "./parse.js"

export interface Deps {
  readonly cli: ProjectCli
  /** The project folder: the OpenCode session's location. */
  readonly cwd: string
  /** Writes the project-analyst agent into the project when it has none; true when it wrote it. */
  readonly writeAnalyst: (cwd: string) => boolean
  /** Is the process alive? */
  readonly alive: (pid: number) => boolean
  /** Asks the process to stop (SIGTERM). */
  readonly signal: (pid: number) => void
  /** Waits; a seam so tests need not. */
  readonly sleep: (ms: number) => Effect.Effect<void>
}

/** Where a background job of the plugin keeps its output and its process id: ignored by git (`04_build/runs/`). */
export function jobFiles(cwd: string, job: "plan" | "run" | "ui") {
  const folder = path.join(cwd, "04_build", "runs")
  return { log: path.join(folder, `project-${job}.log`), pid: path.join(folder, `project-${job}.pid`) }
}

export function execute(parsed: Parsed, deps: Deps): Effect.Effect<string> {
  if (parsed.kind === "reply") return Effect.succeed(parsed.text)
  if (parsed.kind === "run") return runAndReply(parsed.args, parsed.analyst === true, deps)
  if (parsed.kind === "start") return start(parsed.args, parsed.job, deps)
  if (parsed.kind === "stop") return stop(deps)
  if (parsed.kind === "ui") return dashboard(parsed.args, deps)
  if (parsed.kind === "ui-stop") return stopDashboard(deps)
  return doctor(deps)
}

function runAndReply(args: readonly string[], analyst: boolean, deps: Deps) {
  return deps.cli.run(args, deps.cwd).pipe(
    Effect.map((done) => {
      const out = done.out || (done.code === 0 ? "done" : `failed (exit ${done.code})`)
      if (!analyst || done.code !== 0) return out
      const wrote = deps.writeAnalyst(deps.cwd)
      return wrote ? `${out}\n\nAdded the project-analyst agent (.opencode/agents/project-analyst.md): switch to it to write the requirements.` : out
    }),
  )
}

function start(args: readonly string[], job: "plan" | "run", deps: Deps) {
  const files = jobFiles(deps.cwd, job)
  const running = readPid(files.pid)
  if (running && deps.alive(running))
    return Effect.succeed(`The ${job === "run" ? "build" : "planning"} is running already (process ${running}). Its output: ${relative(deps, files.log)}. Stop it with /project-stop.`)
  return deps.cli.start(args, deps.cwd, files.log).pipe(
    Effect.map((pid) => {
      if (pid === 0) return "The project tool (sdd-harness) is not installed: install-sdd.sh --project (install-sdd.ps1 -Project on Windows)."
      writeFileSync(files.pid, `${pid}\n`)
      const what = job === "run" ? "build" : "planning"
      return `Started the ${what} (sdd-harness ${args.join(" ")}, process ${pid}). It runs on when this session ends. Its output: ${relative(deps, files.log)}; where it stands: the project_status tool or /project-doctor. Stop it with /project-stop.`
    }),
  )
}

function stop(deps: Deps) {
  return Effect.gen(function* () {
    // The jobs this plugin started, and a build started from a terminal (it holds the run lock).
    const fromJobs = (["run", "plan"] as const).map((job) => readPid(jobFiles(deps.cwd, job).pid))
    const config = yield* deps.cli.run(["config", "--json"], deps.cwd)
    const stateDir = config.code === 0 ? String(parseJson(config.stdout)?.state_dir ?? "") : ""
    const fromLock = stateDir ? readPid(path.join(deps.cwd, stateDir, "run.lock")) : 0
    const pids = [...new Set([...fromJobs, fromLock])].filter((pid) => pid > 0 && deps.alive(pid))
    if (pids.length === 0) return "Nothing is running in this project."
    for (const pid of pids) deps.signal(pid)
    // The tool ends the model attempt and the gate it started, then exits (a few seconds).
    for (let waited = 0; waited < 30_000 && pids.some(deps.alive); waited += 500) yield* deps.sleep(500)
    const left = pids.filter(deps.alive)
    if (left.length > 0) return `Asked process(es) ${pids.join(", ")} to stop; ${left.join(", ")} still running after 30 s.`
    return `Stopped (process ${pids.join(", ")}). The task it was working on resumes on the next /project-run.`
  })
}

/** The dashboard (sdd-harness ui), started once; its address is the first line it prints. */
function dashboard(args: readonly string[], deps: Deps) {
  return Effect.gen(function* () {
    const files = jobFiles(deps.cwd, "ui")
    const running = readPid(files.pid)
    if (running && deps.alive(running))
      return `The dashboard runs at ${addressIn(files.log) ?? "the address in its output"} (process ${running}). /project-ui stop ends it.`
    // A fresh log: an earlier dashboard's address must not be read for this one.
    if (existsSync(files.log)) writeFileSync(files.log, "")
    const pid = yield* deps.cli.start(args, deps.cwd, files.log)
    if (pid === 0) return "The project tool (sdd-harness) is not installed: install-sdd.sh --project (install-sdd.ps1 -Project on Windows)."
    writeFileSync(files.pid, `${pid}\n`)
    for (let waited = 0; waited < 15_000 && addressIn(files.log) === undefined && deps.alive(pid); waited += 250) yield* deps.sleep(250)
    const address = addressIn(files.log)
    if (address === undefined) return `The dashboard did not start. Its output: ${relative(deps, files.log)}`
    return `The dashboard runs at ${address} (process ${pid}), on the machine OpenCode runs on. It keeps running when this session ends; /project-ui stop ends it.`
  })
}

function stopDashboard(deps: Deps) {
  return Effect.gen(function* () {
    const pid = readPid(jobFiles(deps.cwd, "ui").pid)
    if (!pid || !deps.alive(pid)) return "No dashboard is running for this project."
    deps.signal(pid)
    for (let waited = 0; waited < 10_000 && deps.alive(pid); waited += 250) yield* deps.sleep(250)
    return deps.alive(pid) ? `Asked the dashboard (process ${pid}) to stop; it is still running after 10 s.` : `Stopped the dashboard (process ${pid}).`
  })
}

/** The address the latest `sdd-harness ui` printed: `harness ui: http://127.0.0.1:PORT/  (...)`. */
function addressIn(log: string) {
  if (!existsSync(log)) return undefined
  return [...readFileSync(log, "utf8").matchAll(/^harness ui: (\S+)/gm)].at(-1)?.[1]
}

function doctor(deps: Deps) {
  const checks: [string, readonly string[]][] = [
    ["Project tool", ["version"]],
    ["Stacks", ["profiles"]],
    ["Environment", ["preflight"]],
    ["Rules", ["rules", "status"]],
    ["Project", ["validate"]],
    ["Build", ["status"]],
  ]
  return Effect.forEach(checks, ([title, args]) =>
    deps.cli.run(args, deps.cwd).pipe(Effect.map((done) => `## ${title}${done.code === 0 ? "" : ` (exit ${done.code})`}\n${done.out || "-"}`)),
  ).pipe(Effect.map((sections) => sections.join("\n\n")))
}

function readPid(file: string) {
  if (!existsSync(file)) return 0
  const pid = Number.parseInt(readFileSync(file, "utf8").trim() || "0", 10)
  return Number.isFinite(pid) ? pid : 0
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function relative(deps: Deps, file: string) {
  return path.relative(deps.cwd, file)
}
