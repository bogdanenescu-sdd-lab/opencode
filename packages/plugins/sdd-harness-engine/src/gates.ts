// Deterministic acceptance gates. A task is DONE only when every gate listed for it passes; the model's own claims are
// never consulted. Ported from gen-harness gates.py.
//
// Built-in gates need no stack knowledge (scope, locked, nostub, size, headings, hastests: checks.ts); `tests` and
// `red` use the stack's test command and reporter; every other gate is a shell command from `gates.commands`, a plugin
// function, or an engine gate handed in by the caller (the stage gates). Commands run through the execution port
// (execenv.ts): filtered environment, optional sandbox, process group killed on timeout.

import { existsSync } from "node:fs"
import path from "node:path"
import type { Task } from "./backlog.js"
import * as checks from "./checks.js"
import { ExecEnv, pyFormat, timedOut } from "./execenv.js"
import * as failures from "./failures.js"
import { matches } from "./glob.js"
import { governed } from "./governance.js"
import { problems as layoutProblems } from "./layout.js"
import { isStage, kindOutside, pyMatch, SAFE_NAME, SAFE_SELECTOR, touched } from "./protect.js"
import { pyRegex } from "./pyregex.js"
import { text as redact } from "./redact.js"
import { type Counts, make as makeReporter, type Reporter } from "./reporters.js"
import { isMapping } from "./yaml.js"

const NOISE = /^\s*(Download(ing|ed)|Progress|\[INFO\] (Download|Copying|skip|---))/
const SIGNAL =
  /(\[ERROR\]|ERROR|FAIL|Tests run:.*(Failures: [1-9]|Errors: [1-9])|expected|but was|Exception|error TS\d+|AssertionError|Caused by|Violation|violated|cannot find symbol|Traceback|✗|×|Error:|ArchRule)/
export const CATALOG = path.join(import.meta.dir, "catalog")

export class GateResult {
  constructor(
    readonly name: string,
    readonly ok: boolean,
    public summary: string,
    public detail = "",
    readonly kind: string = failures.TASK, // TASK, TIMEOUT (both charged) or ENV (waited out)
    readonly flaky = false, // passed only on the rerun allowed by `gates.flaky`
  ) {}
}

/** What a plugin gate receives. `cfg` is the whole effective configuration. */
export interface GateContext {
  readonly task: Task
  readonly changed: string[]
  readonly lockedChanged: string[]
  readonly root: string
  readonly cfg: Record<string, unknown>
  readonly checkpoint?: string
}

export type GateFn = (context: GateContext) => GateResult | Promise<GateResult>

/** Keeps the lines a model needs to fix the failure; drops build noise. */
export function condense(output: string, maxLines = 120) {
  const lines = splitLines(output).filter((line) => !NOISE.test(line))
  const near = lines.flatMap((line, index) => (SIGNAL.test(line) ? lines.slice(Math.max(0, index - 1), index + 3) : []))
  const picked = near.length > 0 ? near : lines.slice(-maxLines)
  return [...new Set(picked)].slice(0, maxLines).join("\n")
}

/** Files a split parent is verified on: changes inside its own allowed paths. */
export function parentFiles(changed: string[], task: Task) {
  return changed.filter((file) => matches(file, task.paths))
}

/** `catalog:<name>` loads a bundled gate module (src/catalog/<name>.ts); anything else is a module of the project. */
export async function loadPlugins(root: string, files: string[]) {
  const found: Record<string, GateFn> = {}
  for (const rel of files) {
    const bundled = rel.startsWith("catalog:")
    const file = bundled ? path.join(CATALOG, `${rel.slice("catalog:".length)}.ts`) : path.join(root, rel)
    if (!existsSync(file)) throw new Error(bundled ? `bundled gate ${rel} is not available in this engine yet (HX-6)` : `cannot load gate plugin ${rel}`)
    const module: { GATES?: unknown } = await import(file)
    if (!isMapping(module.GATES)) throw new Error(`gate plugin ${rel} must export GATES = {name: function}`)
    Object.assign(found, module.GATES)
  }
  return found
}

export interface GatesOptions {
  /** gate name -> message when a service the gate needs is down, else undefined */
  readonly precheck?: (name: string) => string | undefined | Promise<string | undefined>
  readonly execenv?: ExecEnv
  /** the whole configuration (what plugin gates receive); default: just the gates section */
  readonly fullCfg?: Record<string, unknown>
  readonly extra?: Record<string, GateFn>
}

export class Gates {
  readonly fullCfg: Record<string, unknown>
  readonly exec: ExecEnv
  readonly commands: Record<string, string>
  readonly timeout: number
  readonly sizeLimits: Record<string, number>
  readonly forbidden: RegExp[]
  readonly nostubExtensions: string[]
  readonly testGlobs: string[]
  readonly reporter: Reporter
  readonly compileMarkers: string[]
  readonly envMarkers: string[]
  readonly flaky: Record<string, unknown>
  readonly redErrors: string
  /** Existing test files the task changed without naming them (protect.ts). */
  protectedChanged: string[] = []

  /** `cfg` is the `gates` section. Use Gates.create, which loads the plugin gates. */
  private constructor(
    readonly root: string,
    readonly cfg: Record<string, unknown>,
    readonly plugins: Record<string, GateFn>,
    readonly options: GatesOptions,
  ) {
    this.fullCfg = options.fullCfg ?? { gates: cfg }
    this.exec = options.execenv ?? ExecEnv.passthrough()
    this.commands = Object.fromEntries(Object.entries(section(cfg, "commands")).map(([key, value]) => [key, String(value)]))
    this.timeout = Number(cfg.timeout_seconds ?? 1800)
    this.sizeLimits = Object.fromEntries(Object.entries(section(cfg, "max_lines")).map(([key, value]) => [key, Number(value)]))
    this.forbidden = list(cfg.forbidden_patterns).map((pattern) => pyRegex(pattern))
    const extensions = list(cfg.nostub_extensions).length > 0 ? list(cfg.nostub_extensions) : Object.keys(this.sizeLimits)
    this.nostubExtensions = extensions.map((extension) => `.${extension.replace(/^\.+/, "")}`)
    this.testGlobs = list(cfg.test_globs)
    this.reporter = makeReporter(cfg.reporter ?? { type: "none" })
    this.compileMarkers = list(cfg.compile_error_markers)
    this.envMarkers = list(cfg.env_markers)
    this.flaky = section(cfg, "flaky")
    this.redErrors = String(cfg.red_errors ?? "forbid")
  }

  static async create(root: string, cfg: Record<string, unknown>, options: GatesOptions = {}) {
    const plugins = { ...(await loadPlugins(root, list(cfg.plugins))), ...(options.extra ?? {}) }
    return new Gates(root, cfg, plugins, options)
  }

  /** Commands that may change the candidate (formatters, generators) run before any gate judges it. */
  async prepare(task: Task) {
    for (const [index, template] of list(this.cfg.prepare).entries()) {
      const [result] = await this.command(`prepare-${index + 1}`, template, task)
      if (!result.ok) return result
    }
    return undefined
  }

  /** Gates are ordered cheap -> expensive; the run stops at the first failure. */
  async runAll(task: Task, changed: string[], lockedChanged: string[], checkpoint?: string) {
    const results: GateResult[] = []
    for (const name of task.gates) {
      const result = await this.runOne(name, task, changed, lockedChanged, checkpoint)
      results.push(result)
      if (!result.ok) break
    }
    return results
  }

  /**
   * Runs one gate. A required service that is down is an ENV failure (not the task's fault); a failure listed in
   * `gates.flaky.gates` is rerun up to `gates.flaky.rerun` times and a pass on the rerun is recorded as flaky.
   */
  async runOne(name: string, task: Task, changed: string[], lockedChanged: string[], checkpoint?: string) {
    const missing = await this.options.precheck?.(name)
    if (missing) return new GateResult(name, false, `required service not ready: ${missing}`, "", failures.ENV)
    const result = await this.judge(name, task, changed, lockedChanged, checkpoint)
    // Kept and shown: no credential stays.
    result.detail = redact(result.detail)
    result.summary = redact(result.summary)
    if (result.ok || result.kind !== failures.TASK || !list(this.flaky.gates).includes(name)) return result
    for (let round = 0; round < Number(this.flaky.rerun ?? 1); round++) {
      const again = await this.judge(name, task, changed, lockedChanged, checkpoint)
      if (again.ok) return new GateResult(name, true, `${again.summary} - PASSED ON RERUN (flaky)`, `first failure:\n${result.detail}`, failures.TASK, true)
    }
    return result
  }

  private async judge(name: string, task: Task, changed: string[], lockedChanged: string[], checkpoint?: string): Promise<GateResult> {
    const governedScope = name === "scope" && "governance" in this.fullCfg
    if (governedScope) {
      // Whatever the task's paths say: rules are changed by people, with approval, never by a task.
      const ruled = changed.filter((file) => governed(file, this.fullCfg))
      if (ruled.length > 0) return new GateResult("scope", false, "rule files were changed; rules change only with a person's approval", ruled.join("\n"))
    }
    if (governedScope && !isStage(task)) {
      const kept = touched(changed, this.fullCfg)
      if (kept.length > 0) return new GateResult("scope", false, "files of the harness workspace were changed; no task may write there", kept.join("\n"))
      const other = "backlog_rules" in this.fullCfg ? kindOutside(task, changed, this.fullCfg) : []
      if (other.length > 0) return new GateResult("scope", false, `a ${task.kind} task changed files that are not ${task.kind} work`, other.join("\n"))
      if (this.protectedChanged.length > 0)
        return new GateResult(
          "scope",
          false,
          "protected files of finished work were changed or deleted (tests, architecture rules); only the task that wrote them changes them - add a new test file",
          this.protectedChanged.join("\n"),
        )
    }
    const internal: Record<string, () => checks.Check> = {
      scope: () => checks.scope(task.paths, changed),
      locked: () => checks.locked(lockedChanged),
      nostub: () => checks.nostub(this.root, changed, this.forbidden, this.nostubExtensions),
      size: () => checks.size(this.root, changed, this.sizeLimits),
      headings: () => checks.headings(this.root, task.require_headings),
      hastests: () => checks.hastests(changed, this.testGlobs),
    }
    const builtIn = internal[name]
    if (builtIn) {
      const [ok, summary, detail] = builtIn()
      return new GateResult(name, ok, summary, detail)
    }
    if (name === "layout") {
      const found = "project" in this.fullCfg ? layoutProblems(this.root, this.fullCfg, changed, task) : []
      return new GateResult(
        name,
        found.length === 0,
        found.length === 0 ? "every file has its place in the project structure" : "files outside the project structure",
        found.slice(0, 40).join("\n"),
      )
    }
    if (name === "tests") return this.tests(task)
    if (name === "red") return this.red(task)
    const plugin = this.plugins[name]
    if (plugin) {
      const result = await plugin({ task, changed, lockedChanged, root: this.root, cfg: this.fullCfg, checkpoint })
      return result instanceof GateResult ? result : new GateResult(name, false, "plugin returned no GateResult")
    }
    const command = this.commands[name]
    if (command !== undefined) return list(this.cfg.counted).includes(name) ? this.counted(name, task) : (await this.command(name, command, task))[0]
    return new GateResult(name, false, `unknown gate '${name}'`)
  }

  private async runTests(task: Task): Promise<[GateResult, Counts | undefined, string]> {
    this.reporter.clear(this.root)
    const command = this.commands.tests
    if (command === undefined) return [new GateResult("tests", false, "gates.commands.tests is not configured"), undefined, ""]
    const [result, output] = await this.command("tests", command, task)
    return [result, this.reporter.counts(this.root, output), output]
  }

  /** A command that ended well proves nothing when the report disagrees. */
  private distrust(name: string, counts: Counts | undefined) {
    const files = this.reporter.wantsTestFiles ? checks.testFiles(this.root, this.testGlobs) : []
    const forged = this.reporter.problems(this.root, files)
    if (forged.length > 0) return new GateResult(name, false, "the test report cannot be trusted", forged.slice(0, 20).join("\n"))
    const bad = (counts?.failures ?? 0) + (counts?.errors ?? 0)
    if (bad)
      return new GateResult(
        name,
        false,
        `the command ended without an error although ${bad} test(s) failed - the build is set to ignore failing tests; remove that setting`,
      )
    return undefined
  }

  /** A command gate that runs tests (`gates.counted`): its report is read too. */
  private async counted(name: string, task: Task) {
    this.reporter.clear(this.root)
    const [result, output] = await this.command(name, this.commands[name] ?? "", task)
    return result.ok ? (this.distrust(name, this.reporter.counts(this.root, output)) ?? result) : result
  }

  private async tests(task: Task) {
    const [result, counts] = await this.runTests(task)
    if (!result.ok) return result
    if (!counts) return new GateResult("tests", true, "tests command ok (no reporter: counts not checked)")
    const distrust = this.distrust("tests", counts)
    if (distrust) return distrust
    if (counts.tests < task.min_tests)
      return new GateResult("tests", false, `only ${counts.tests} test(s) ran for selector '${task.tests}', need >= ${task.min_tests}`)
    if (counts.skipped) return new GateResult("tests", false, `${counts.skipped} test(s) skipped - skipping is not allowed`)
    return new GateResult("tests", true, `${counts.tests} test(s) passed`)
  }

  /** Test-first tasks: tests must compile, run, and FAIL on assertions; an error proves nothing about the behaviour. */
  private async red(task: Task) {
    const [result, counts, output] = await this.runTests(task)
    if (result.kind === failures.ENV || result.kind === failures.TIMEOUT) return new GateResult("red", false, result.summary, result.detail, result.kind)
    if (this.compileMarkers.some((marker) => output.includes(marker))) return new GateResult("red", false, "tests do not compile", result.detail)
    if (!counts) {
      if (result.ok) return new GateResult("red", false, "tests pass before implementation - they do not test the behaviour")
      return new GateResult("red", true, "tests fail as expected")
    }
    if (counts.tests < task.min_tests) return new GateResult("red", false, `expected >= ${task.min_tests} new tests, found ${counts.tests}`, result.detail)
    if (counts.failures + counts.errors === 0) return new GateResult("red", false, "tests pass before implementation - they do not test the behaviour")
    if (counts.errors && this.redErrors !== "allow")
      return new GateResult(
        "red",
        false,
        `${counts.errors} test(s) end in an error instead of a failed assertion - make the stubs return a wrong value so the assertions fail`,
        result.detail,
      )
    return new GateResult("red", true, `${counts.tests} tests, ${counts.failures + counts.errors} failing as expected`)
  }

  private async command(name: string, template: string, task: Task): Promise<[GateResult, string]> {
    const pattern = String(section(this.fullCfg, "backlog_rules").tests_pattern || SAFE_SELECTOR)
    if (!pyMatch(pattern, task.tests || "") || !SAFE_NAME.test(task.id || ""))
      return [new GateResult(name, false, "the task's test selector or id is not safe to put into a command", `tests: ${pyQuote(task.tests)}`), ""]
    const cmd = pyFormat(template, { tests: task.tests || "NONE", task: task.id })
    const proc = await this.exec.run(cmd, this.root, this.timeout)
    const output = `${proc.stdout}\n${proc.stderr}`
    if (proc.returncode === 0) return [new GateResult(name, true, `\`${cmd}\` ok`), output]
    if (timedOut(proc))
      return [
        new GateResult(name, false, `\`${cmd}\` did not finish within ${this.timeout}s (hanging test or endless loop?)`, condense(output), failures.TIMEOUT),
        output,
      ]
    const kind = failures.matches(output, this.envMarkers) ? failures.ENV : failures.TASK
    return [new GateResult(name, false, `\`${cmd}\` failed (exit ${proc.returncode})`, condense(output), kind), output]
  }
}

function splitLines(text: string) {
  const lines = text.split(/\r\n|\r|\n/)
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines
}

/** Python's repr() of a short string, as gen-harness shows an unsafe selector. */
function pyQuote(text: string) {
  return text.includes("'") && !text.includes('"') ? `"${text}"` : `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`
}

function section(value: Record<string, unknown>, key: string) {
  const found = value[key]
  return isMapping(found) ? found : {}
}

function list(value: unknown) {
  return Array.isArray(value) ? value.map(String) : []
}
