// The engine's wiring: one object that holds the ports (state, git, model adapter, CI, clock, notifier, execution
// environment) and the small helpers every step needs. The steps (attempts, split, verify) receive it instead of
// building their own collaborators, so each can be constructed and tested alone with fakes. Ported from gen-harness
// runtime.py.

import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { ModelAdapter } from "./adapters/base.js"
import { make as makeAdapter, planningChoice } from "./adapters/index.js"
import type { Task } from "./backlog.js"
import type { CiResult } from "./ci/base.js"
import { make as makeCi } from "./ci/index.js"
import { type Clock, Notifier, realClock } from "./clock.js"
import { ContextBuilder, digest } from "./context.js"
import type { Usage } from "./costs.js"
import { ExecEnv, pyFormat } from "./execenv.js"
import { type GateFn, Gates } from "./gates.js"
import { staticRoot } from "./glob.js"
import type { Git } from "./gitops.js"
import { makeGit } from "./planning.js"
import { pyDumps } from "./pyjson.js"
import { Recorder } from "./recorder.js"
import { State } from "./state.js"
import { isMapping } from "./yaml.js"

/** A digest of the effective configuration, as gen-harness computes it. */
export function configDigest(cfg: Record<string, unknown>) {
  const visible = Object.fromEntries(Object.entries(cfg).filter(([key]) => !key.startsWith("_")))
  return createHash("sha256").update(pyDumps(visible, { sortKeys: true })).digest("hex").slice(0, 16)
}

/** A CI backend: pushes the working branch and waits for the pipeline of a commit (ci/). */
export interface CiBackend {
  push(): Promise<string | undefined>
  wait(sha: string): Promise<CiResult>
}

export interface Ports {
  readonly ci?: CiBackend
  readonly clock?: Clock
  readonly git?: Git
  readonly adapter?: ModelAdapter
  readonly notifier?: Notifier
  readonly state?: State
}

export class Engine {
  readonly configuredAdapter: string
  readonly clock: Clock
  readonly exec: ExecEnv
  readonly state: State
  readonly git: Git
  readonly notifier: Notifier
  /** undefined: CI is off, or a dry run without an injected backend */
  readonly ci: CiBackend | undefined
  readonly ctx: ContextBuilder
  adapter: ModelAdapter
  readonly identityText: string
  readonly identityPath: string
  readonly replayBase: { config_sha: string; identity_sha: string; profile: string; sandbox: string }
  readonly recorder: Recorder
  toolchain: Record<string, string> = {}
  tasks: Record<string, Task> = {}
  runUsage: Usage = {}
  private identities = new Map<string, [string, string]>()
  private planningAdapter?: ModelAdapter

  constructor(
    readonly root: string,
    readonly cfg: Record<string, unknown>,
    readonly dryRun = false,
    ports: Ports = {},
  ) {
    const model = section(cfg, "model")
    this.configuredAdapter = String(model.adapter ?? "")
    if (dryRun) model.adapter = "fake"
    model.name = process.env[String(model.env_override || "HARNESS_MODEL")] ?? model.name
    this.exec = new ExecEnv(cfg, process.env, root)
    this.state = ports.state ?? new State(path.join(root, String(cfg.state_dir)))
    this.git = ports.git ?? makeGit(root, cfg)
    this.notifier = ports.notifier ?? new Notifier(root, String(cfg.notify_command ?? ""))
    this.clock = ports.clock ?? realClock
    this.ci = ports.ci ?? (dryRun ? undefined : makeCi(root, section(cfg, "ci"), this.clock))
    this.ctx = new ContextBuilder(root, cfg)
    this.adapter = ports.adapter ?? makeAdapter(root, cfg, this.exec)
    this.identityText = this.ctx.identity()
    this.identityPath = path.join(root, String(cfg.state_dir), "AGENTS.md")
    this.replayBase = {
      config_sha: configDigest(cfg),
      identity_sha: digest(this.identityText),
      profile: String(cfg.profile ?? ""),
      sandbox: this.exec.describe(),
    }
    this.recorder = new Recorder(this)
  }

  writeIdentity() {
    mkdirSync(path.dirname(this.identityPath), { recursive: true })
    writeFileSync(this.identityPath, this.identityText)
  }

  /**
   * [path, text] of the identity an attempt of this task gets: the role of its kind when one is defined
   * (`roles.<kind>`), else the project's. Each role's identity is written once, next to the default one.
   */
  identityFor(task: Task): [string, string] {
    if (!isMapping(section(this.cfg, "roles")[task.kind])) return [this.identityPath, this.identityText]
    const known = this.identities.get(task.kind)
    if (known) return known
    const text = this.ctx.identity(task.kind)
    const file = path.join(path.dirname(this.identityPath), `AGENTS-${task.kind}.md`)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
    this.identities.set(task.kind, [file, text])
    return [file, text]
  }

  async captureToolchain() {
    const out: Record<string, string> = {}
    for (const [name, cmd] of Object.entries(section(this.cfg, "toolchain"))) {
      const proc = await this.exec.run(String(cmd), this.root, 60)
      const lines = (proc.stdout + proc.stderr).trim().split("\n").filter(Boolean)
      out[name] = lines[0]?.trim() ?? "(no output)"
    }
    this.toolchain = out
    return out
  }

  /** A required service that is down, by name (gates.requires: gate -> preflight check names). */
  async precheck(gate: string) {
    const required = section(section(this.cfg, "gates"), "requires")[gate]
    const wanted = Array.isArray(required) ? required.map(String) : []
    for (const check of Array.isArray(this.cfg.preflight) ? this.cfg.preflight : []) {
      if (!isMapping(check) || !wanted.includes(String(check.name))) continue
      if ((await this.exec.run(String(check.cmd), this.root, 120)).returncode !== 0) return String(check.name)
    }
    return undefined
  }

  gates(folder: string, extra?: Record<string, GateFn>) {
    return Gates.create(folder, section(this.cfg, "gates"), {
      precheck: (name) => this.precheck(name),
      execenv: this.exec,
      fullCfg: this.cfg,
      extra,
    })
  }

  /** [adapter, model] of the planning stages. A dry run plans with the fake adapter too. */
  planner(model = ""): [ModelAdapter, string] {
    const choice = planningChoice(this.cfg, model, this.configuredAdapter)
    if (this.dryRun || choice.same_adapter) return [this.adapter, choice.model]
    this.planningAdapter ??= makeAdapter(this.root, this.cfg, this.exec, choice.adapter)
    return [this.planningAdapter, choice.model]
  }

  ladder(task: Task): Record<string, unknown>[] {
    const ladders = section(this.cfg, "ladder")
    const steps = ladders[task.kind] ?? ladders.default
    return Array.isArray(steps) ? steps : []
  }

  /** A ladder step's model wins over the task's, then the model of the task kind's role, then the configured one. */
  modelFor(task: Task, step: Record<string, unknown> = {}) {
    const role = section(section(this.cfg, "roles"), task.kind)
    return String(step.model || task.model || role.model || section(this.cfg, "model").name || "")
  }

  runDir(taskId: string, name: string) {
    return path.join(this.root, String(this.cfg.runs_dir), taskId, name)
  }

  /** Folders a task may write to, as git clean roots; never the repository root, git or harness state. */
  cleanRoots(task: Task | undefined) {
    if (!task) return []
    const stateDir = String(this.cfg.state_dir)
    const runsDir = String(this.cfg.runs_dir)
    const roots = task.paths
      .map((pattern) => staticRoot(pattern).replace(/\/+$/, ""))
      .filter((root) => root && root !== ".git" && !root.startsWith(".git/") && !root.startsWith(stateDir) && !root.startsWith(runsDir))
    return [...new Set(roots)].sort()
  }

  verifyText(task: Task) {
    const verify = section(this.cfg, "model_verify")
    const commands = verify[task.kind] ?? verify.default
    return (Array.isArray(commands) ? commands : [])
      .map((command) => `- \`${pyFormat(String(command), { tests: task.tests || "NONE", task: task.id })}\``)
      .join("\n")
  }

  prefix() {
    return String(section(this.cfg, "git").commit_prefix ?? "")
  }

  async notify(event: string, message: string) {
    await this.notifier.send(event, message)
  }

  commitFiles(taskId: string) {
    const commit = this.state.has(taskId) ? this.state.task(taskId).commit : null
    return typeof commit === "string" && commit ? this.git.changedInCommit(commit) : []
  }
}

function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}
