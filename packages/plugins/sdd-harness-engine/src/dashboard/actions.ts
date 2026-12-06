// What the dashboard may change, and under which conditions. Ported from gen-harness uiactions.py (HX-15).
//
// Reading is always possible. Changing the project (submitting a requirement, approving a document, starting or
// stopping a job) needs all of this:
//
//   * actions are switched on (`sdd-harness ui --read-only` switches them off; listening beyond this machine switches
//     them off unless `--allow-remote-actions` is given);
//   * the request carries the session token, which only a page served by this server can read, and comes from this
//     server's own origin, so another web site open in the same browser cannot act on the project;
//   * a run owns the working branch until it ends, so while a run or a job is active a change to the documents is
//     committed to the inbox branch (the harness takes it in after its current task) and no second job is started.

import { randomBytes } from "node:crypto"
import { isIP } from "node:net"
import { hostname } from "node:os"
import path from "node:path"
import { ADAPTERS, planningChoice } from "../adapters/index.js"
import { load } from "../backlog.js"
import { clean, overview, PlanError, submissions, submit, withdraw } from "../planning.js"
import { approve, approveRules, document, saveDocument } from "../review.js"
import { sign } from "../signoff.js"
import { NAMES as STAGES } from "../stages.js"
import { State } from "../state.js"
import { isMapping } from "../yaml.js"
import type { Logins, User } from "./auth.js"
import { Jobs } from "./jobs.js"

export const MAX_BODY = 256 * 1024
const LOOPBACK = ["127.0.0.1", "localhost", "::1"]
const WILDCARD = ["0.0.0.0", "::", ""]

type Config = Record<string, unknown>

export class Session {
  readonly token = randomBytes(32).toString("base64url")
  /** Set by the server: HTTPS changes the origin and the cookie. */
  tls = false
  /** `--host-name`: other names this server is reached by. */
  names: readonly string[] = []
  /** Set by the server once it knows the project's state folder. */
  logins: Logins | undefined
  private jobList: Jobs | undefined

  constructor(
    readonly root: string,
    readonly configFile: string | undefined,
    readonly actions: boolean,
    readonly dryRun: boolean,
  ) {}

  /** What the page may know before and after a login: the action token only goes to someone who may act. */
  info(user: User | undefined) {
    const need = Boolean(this.logins?.required())
    const known = user !== undefined || !need
    return { actions: this.actions, dry_run: this.dryRun, login_required: need, user: user ?? null, token: this.actions && known ? this.token : "" }
  }

  state(cfg: Config) {
    return new State(path.join(this.root, String(cfg.state_dir)))
  }

  jobs(cfg: Config) {
    this.jobList ??= new Jobs(this.root, String(cfg.state_dir), this.configFile, this.dryRun)
    return this.jobList
  }

  /** Why the project's files must not be touched right now ("" = they may). */
  busy(cfg: Config) {
    const job = this.jobs(cfg).anyRunning()
    if (job) return `the ${job} job is running; wait for it or stop it`
    if (this.state(cfg).runnerPid()) return "a harness run is active on this project; wait for it to finish"
    return ""
  }

  // -- reading --------------------------------------------------------------------------------------------------------
  async plan(cfg: Config) {
    const jobs = this.jobs(cfg)
    return {
      ...(await overview(this.root, cfg, this.state(cfg))),
      jobs: Object.fromEntries(["plan", "build"].map((name) => [name, jobs.status(name)])),
      busy: this.busy(cfg),
      planning: planningChoice(cfg),
    }
  }

  /** Who submitted the requirement in this file (undefined when there is no such submission). */
  submitter(cfg: Config, rel: string) {
    return submissions(this.root, cfg, this.state(cfg)).find((item) => item.file === rel)?.author
  }

  document(cfg: Config, rel: string) {
    return document(this.root, cfg, this.state(cfg), rel)
  }

  // -- changing -------------------------------------------------------------------------------------------------------
  /**
   * Documents may change at any time: while a run or a job is active the change goes to the inbox branch and the
   * harness takes it in after its current task. Starting a job needs the project to be free.
   */
  async act(cfg: Config, route: string, body: Record<string, unknown>): Promise<[number, unknown]> {
    const state = this.state(cfg)
    const busy = Boolean(this.busy(cfg))
    const author = String(body.author ?? "")
    const actions: Record<string, () => Promise<unknown>> = {
      "/api/requirements": () => submit(this.root, cfg, state, String(body.kind ?? ""), String(body.title ?? ""), author, String(body.body ?? ""), busy),
      "/api/requirements/withdraw": () => withdraw(this.root, cfg, state, String(body.file ?? ""), author, busy),
      "/api/approve": () => approve(this.root, cfg, state, Array.isArray(body.files) && body.files.length > 0 ? body.files.map(String) : undefined, author, busy),
      "/api/plan/start": () => this.start(cfg, "plan", { from: body.from || "requirements", model: String(body.model ?? "").trim() }, author),
      "/api/build/start": () => this.start(cfg, "build", {}, author),
      "/api/document": () => saveDocument(this.root, cfg, state, String(body.file ?? ""), String(body.text ?? ""), author, busy),
      "/api/rules/approve": () => approveRules(this.root, cfg, state, author, busy),
      "/api/signoff": async () => sign(this.root, cfg, state, await load(this.root, cfg), Number(body.phase ?? -1), author, busy),
      "/api/plan/stop": () => this.stop(cfg, "plan", author),
      "/api/build/stop": () => this.stop(cfg, "build", author),
    }
    const action = actions[route]
    if (action === undefined) return [404, { error: "unknown action" }]
    try {
      return [200, await action()]
    } catch (error) {
      if (!(error instanceof PlanError)) throw error
      return [error.message.includes("running") || error.message.includes("active") ? 409 : 400, { error: error.message }]
    }
  }

  private async start(cfg: Config, name: string, options: Record<string, unknown>, rawAuthor: string) {
    const author = clean(rawAuthor, "author")
    const busy = this.busy(cfg)
    if (busy) throw new PlanError(busy)
    const state = this.state(cfg)
    const plan = await overview(this.root, cfg, state)
    const ready = plan.ready
    if (!plan.rules.ok) throw new PlanError("the rules changed and wait for approval; review and approve them first")
    if (name === "plan") {
      if (!(STAGES as readonly string[]).includes(String(options.from))) throw new PlanError("unknown stage")
      if (!ready.plan) throw new PlanError("submit at least one requirement first")
      const choice = planningChoice(cfg)
      const adapter = ADAPTERS[choice.adapter as keyof typeof ADAPTERS]
      const why = options.model && adapter ? adapter.modelProblem(String(options.model)) : ""
      const model = isMapping(cfg.model) ? cfg.model : {}
      if (why && !model.allow_alias) throw new PlanError(`planning model: ${why}`)
    } else if (!ready.build) throw new PlanError(`the build cannot start: ${ready.build_note}`)
    state.log("job_started", null, { job: name, by: author, options, dry_run: this.dryRun })
    return this.jobs(cfg).start(name, options)
  }

  private stop(cfg: Config, name: string, rawAuthor: string) {
    const author = clean(rawAuthor, "author")
    this.state(cfg).log("job_stopped", null, { job: name, by: author })
    return this.jobs(cfg).stop(name)
  }
}

/** Why a changing request is not accepted ("" = it is). */
export function refused(session: Session, headers: Headers, boundHost: string, port: number) {
  if (!session.actions) return "this dashboard is read-only"
  if ((headers.get("X-Harness-Token") ?? "") !== session.token) return "missing or wrong session token"
  const origin = headers.get("Origin")
  if (origin && !sameOrigins(boundHost, port, session.tls, session.names, headers.get("Host") ?? "").has(origin)) return "request from another origin"
  if (!(headers.get("Content-Type") ?? "").includes("application/json")) return "the request body must be JSON"
  return ""
}

/**
 * The origins a browser may send for this server. Listening on every address, the address the request was sent to is
 * the origin (it has passed `hostAllowed`, so it is this machine's and no name of someone else's).
 */
export function sameOrigins(boundHost: string, port: number, tls = false, names: readonly string[] = [], hostHeader = "") {
  const scheme = tls ? "https" : "http"
  const hosts = LOOPBACK.includes(boundHost) ? ["localhost", "127.0.0.1", "[::1]"] : [bracket(boundHost), ...names].filter((host) => !WILDCARD.includes(host))
  const origins = new Set(hosts.map((host) => `${scheme}://${host}:${port}`))
  if (WILDCARD.includes(boundHost) && hostHeader) origins.add(`${scheme}://${hostHeader}`)
  return origins
}

/**
 * Only requests addressed to this machine are answered, so a web page that points its own domain name at this server
 * cannot read or change the project through somebody's browser. On the loopback address that is `localhost` and the
 * loopback addresses; otherwise the address the server listens on, the machine's own name, the names given with
 * `--host-name`, and (listening on every address) any numeric address.
 */
export function hostAllowed(header: string, boundHost: string, port: number, names: readonly string[] = []) {
  const value = header.trim().toLowerCase()
  const split = value.lastIndexOf(":")
  const host = split < 0 ? "" : value.slice(0, split)
  if (split < 0 || value.slice(split + 1) !== String(port) || !host) return false
  if (LOOPBACK.includes(boundHost)) return ["127.0.0.1", "localhost", "[::1]"].includes(host)
  if (new Set([bracket(boundHost.toLowerCase()), ...names.map((name) => name.toLowerCase()), ...machineNames()]).has(host)) return true
  if (!isIP(host.replace(/^\[|\]$/g, ""))) return false
  return WILDCARD.includes(boundHost)
}

function machineNames() {
  return [hostname().toLowerCase()].filter(Boolean)
}

function bracket(host: string) {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host
}
