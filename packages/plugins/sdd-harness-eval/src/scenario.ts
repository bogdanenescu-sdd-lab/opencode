// Runs a scenario through the TypeScript engine the way script/record-baseline.py runs it through gen-harness: a
// fresh copy of the project as one commit, a fresh HOME, the stand-in model first on PATH, the scenario's harness
// commands, then `validate`; the result is the same normalised snapshot (snapshot.ts), comparable with the baseline.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { snapshot } from "./snapshot.js"

const HERE = path.join(import.meta.dir, "..")
export const SCENARIOS = path.join(HERE, "scenarios")
export const BASELINE = path.join(HERE, "baseline")
const ENGINE_CLI = path.join(HERE, "..", "sdd-harness-engine", "src", "cli.ts")
const DEFAULT_STEPS = [["rules", "approve", "--by", "eval"], ["run"]]

/** The snapshot of one run of `name` through the TypeScript engine; the work folder is removed afterwards. */
export function runScenario(name: string) {
  const scenario = path.join(SCENARIOS, name)
  // A folder name as long as the recorder's (Python adds 8 random characters, Bun 6): absolute paths appear in
  // contracts and failure texts, and their length shows in token estimates and in where a long text is cut.
  const work = mkdtempSync(path.join(tmpdir(), `sdd-eval-${name}-ts`))
  const root = path.join(work, "project")
  const home = path.join(work, "home")
  const log = path.join(work, "log")
  try {
    const base = path.join(scenario, "base")
    if (existsSync(base)) cpSync(path.join(SCENARIOS, readFileSync(base, "utf8").trim(), "project"), root, { recursive: true })
    cpSync(path.join(scenario, "project"), root, { recursive: true })
    mkdirSync(home)
    const env: Record<string, string> = {
      PATH: `${path.join(HERE, "standin", "bin")}${path.delimiter}${process.env.PATH ?? ""}`,
      HOME: home,
      LANG: "C.UTF-8",
      TZ: "UTC",
      OPENCODE_EVAL_SCRIPT: path.join(scenario, "script.yaml"),
      OPENCODE_EVAL_LOG: log,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    }
    git(root, env, "init", "-q", "-b", "main")
    git(root, env, "add", "-A")
    git(root, env, "-c", "user.name=eval", "-c", "user.email=eval@localhost", "commit", "-q", "-m", "baseline")
    const results = steps(scenario).map((step) => {
      if (step.length === 1 && step[0] === "@seed-state") {
        seedState(scenario, root, env)
        return { command: step, exit: 0, output: [] as string[] }
      }
      return { command: step, ...harness(root, env, step) }
    })
    results.push({ command: ["validate"], ...harness(root, env, ["validate"]) })
    return snapshot(root, log, home, results)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

export function baseline(name: string): unknown {
  return JSON.parse(readFileSync(path.join(BASELINE, `${name}.json`), "utf8"))
}

function harness(root: string, env: Record<string, string>, args: string[]) {
  const done = Bun.spawnSync(["bun", ENGINE_CLI, ...args], { cwd: root, env, timeout: 1_800_000 })
  return { exit: done.exitCode ?? -1, output: splitlines(done.stdout.toString()) }
}

/** Python's str.splitlines for what a command prints. */
function splitlines(text: string) {
  const lines = text.split(/\r\n|\r|\n/)
  if (lines.at(-1) === "") lines.pop()
  return lines
}

function steps(scenario: string): string[][] {
  const file = path.join(scenario, "steps.json")
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : DEFAULT_STEPS
}

/** The scenario's state.json as the harness's state, {head} being the current commit: a task interrupted by a crash. */
function seedState(scenario: string, root: string, env: Record<string, string>) {
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, env }).stdout.toString().trim()
  mkdirSync(path.join(root, ".harness", "state"), { recursive: true })
  writeFileSync(path.join(root, ".harness", "state", "state.json"), readFileSync(path.join(scenario, "state.json"), "utf8").replaceAll("{head}", head))
}

function git(root: string, env: Record<string, string>, ...args: string[]) {
  const done = Bun.spawnSync(["git", ...args], { cwd: root, env })
  if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`)
}
