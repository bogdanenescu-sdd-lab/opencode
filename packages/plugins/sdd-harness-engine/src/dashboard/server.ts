// `sdd-harness ui`: the project's dashboard over HTTP. Ported from gen-harness uiserver.py (HX-15); the page in ui/ is
// gen-harness's own, unchanged, so the JSON shapes, the cookie and the headers here are gen-harness's too.
//
// It serves one page (ui/) and a small JSON API over the read models in readmodel.ts and runs.ts. It binds to the
// loopback address unless told otherwise and reads the configuration again on every request (so edits show without a
// restart). GET requests only read. POST requests are the plan-mode actions (submit a requirement, approve a document,
// start or stop the planning stages or the build); actions.ts says when they are accepted.
//
//   /api/snapshot                     stages, counters, phases, every task
//   /api/events?after=<line>          the ledger from that line on
//   /api/cost                         token use and cost by task, kind, ladder step and model
//   /api/task?id=<task>               one task: definition, state, attempts with gates
//   /api/file?id=&run=&name=          a file of one attempt (contract, gate report, transcript, ...)
//   /api/session                      whether actions are on, whether a login is needed, who is logged in, and the
//                                     token a changing request must carry
//   POST /api/login, /api/logout      accounts and roles: auth.ts
//   /api/plan                         submissions, the planning stages and their documents, jobs, what may be done next
//   /api/document?file=               a submission, a stage output or the backlog
//   POST /api/requirements, /api/requirements/withdraw, /api/approve, /api/plan/start|stop, /api/build/start|stop

import { existsSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { ConfigError, loadConfig } from "../config.js"
import { MAX_BODY, hostAllowed, refused, sameOrigins, Session } from "./actions.js"
import { AuthError, COOKIE, cookieOf, Logins, may, TTL, type User, usersPath } from "./auth.js"
import { cost, events, snapshot } from "./readmodel.js"
import { detail, readFile } from "./runs.js"

const STATIC = path.join(import.meta.dir, "ui")
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
}
const POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const LOGIN_BODY = 4096

export interface Options {
  readonly host?: string
  readonly port?: number
  readonly configFile?: string
  readonly actions?: boolean
  readonly dryRun?: boolean
  readonly tlsCert?: string
  readonly tlsKey?: string
  readonly names?: readonly string[]
}

/** A running dashboard: its session (token, logins) and the server, which `stop()` closes. */
export async function makeServer(root: string, options: Options = {}) {
  const host = options.host ?? "127.0.0.1"
  const session = new Session(root, options.configFile, options.actions ?? false, options.dryRun ?? false)
  session.tls = Boolean(options.tlsCert)
  session.names = options.names ?? []
  session.logins = await loadConfig(root, { configFile: options.configFile }).then(
    (cfg) => new Logins(usersPath(root, cfg)),
    () => undefined,
  )
  const server = Bun.serve({
    hostname: host,
    port: options.port ?? 8787,
    // Bun refuses a larger body before it reaches the handler; the handler still checks the stated size.
    maxRequestBodySize: MAX_BODY,
    ...(options.tlsCert ? { tls: { cert: Bun.file(options.tlsCert), key: Bun.file(options.tlsKey || options.tlsCert) } } : {}),
    fetch: (request, self) => handle(request, root, options.configFile, session, host, self.port ?? 0),
    // A dropped connection or a bug is answered, never shown on the terminal, which belongs to the operator.
    error: () => answer(500, { error: "internal error" }),
  })
  return { server, session, port: server.port ?? 0, stop: () => server.stop(true) }
}

/** `sdd-harness ui`: serves until Ctrl-C. Fails at once, with a clear message, when the folder is not a project. */
export async function serve(root: string, options: Options & { readonly open?: boolean; readonly readOnly?: boolean; readonly allowRemoteActions?: boolean }) {
  await loadConfig(root, { configFile: options.configFile })
  const host = options.host ?? "127.0.0.1"
  const local = ["127.0.0.1", "localhost", "::1"].includes(host)
  const actions = !options.readOnly && (local || Boolean(options.allowRemoteActions))
  const running = await makeServer(root, { ...options, host, actions })
  // Listening for Ctrl-C before saying where the dashboard is: a stop right after that is a clean stop.
  const stopped = new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const)
      process.once(signal, () => {
        console.log()
        resolve()
      })
  })
  const url = `${options.tlsCert ? "https" : "http"}://${host.includes(":") ? `[${host}]` : host}:${running.port}/`
  const mode = actions ? `plan mode on: requirements can be submitted and jobs started${options.dryRun ? " (dry run: fake model)" : ""}` : "read-only"
  console.log(`harness ui: ${url}  (${mode}; Ctrl-C to stop)`)
  const accounts = Boolean(running.session.logins?.required())
  console.log(
    `login: ${accounts ? "required (accounts exist; `sdd-harness users list`)" : "none - names are typed, not verified (`sdd-harness users add NAME --role approver` turns logins on)"}`,
  )
  if (!local) {
    const names = options.names ?? []
    console.log(
      `note: listening beyond this machine${accounts ? "" : ", without a login"}; the page shows contracts and transcripts` +
        (actions ? " and can change the project" : "; actions are off (--allow-remote-actions turns them on)") +
        `\n      answered: requests to this machine's address or name${names.length > 0 ? `, and to ${names.join(", ")}` : " (reached by another name? add --host-name NAME)"}` +
        (accounts && !options.tlsCert ? "\n      passwords travel unencrypted over plain HTTP: pass --tls-cert and --tls-key" : ""),
    )
  }
  if (options.open) {
    const command = openCommand(url)
    // No browser opener (a server, an SSH session): the address above is what to open.
    if (Bun.which(command[0] ?? "")) Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" })
    else console.log("open the address above in a browser")
  }
  await stopped
  running.stop()
  return 0
}

async function handle(request: Request, root: string, configFile: string | undefined, session: Session, boundHost: string, port: number) {
  const url = new URL(request.url)
  const headers = request.headers
  if (!hostAllowed(headers.get("Host") ?? "", boundHost, port, session.names)) return answer(403, { error: "request not addressed to this machine" })
  const user = session.logins?.user(cookieOf(headers.get("Cookie") ?? ""))
  if (request.method === "POST") return post(request, url.pathname, root, configFile, session, boundHost, port, user)
  if (request.method !== "GET" && request.method !== "HEAD") return answer(501, { error: "unsupported method" })
  if (url.pathname === "/api/session") return answer(200, session.info(user))
  if (url.pathname.startsWith("/api/")) {
    if (session.logins?.required() && user === undefined) return answer(401, { error: "log in first" })
    try {
      const [code, payload] = await api(url.pathname, Object.fromEntries(url.searchParams), root, configFile, session)
      return answer(code, payload)
    } catch (error) {
      if (!(error instanceof ConfigError || error instanceof TypeError || error instanceof SyntaxError)) throw error
      return answer(500, { error: error.message })
    }
  }
  return page(url.pathname)
}

async function api(route: string, query: Record<string, string>, root: string, configFile: string | undefined, session: Session): Promise<[number, unknown]> {
  const cfg = await loadConfig(root, { configFile })
  const routes: Record<string, () => unknown> = {
    "/api/snapshot": () => snapshot(root, cfg),
    "/api/events": () => events(root, cfg, Number.parseInt(query.after || "0", 10) || 0),
    "/api/cost": () => cost(root, cfg),
    "/api/task": () => detail(root, cfg, query.id ?? ""),
    "/api/file": () => readFile(root, cfg, query.id ?? "", query.run ?? "", query.name ?? ""),
    "/api/plan": () => session.plan(cfg),
    "/api/document": () => session.document(cfg, query.file ?? ""),
  }
  const route_ = routes[route]
  if (route_ === undefined) return [404, { error: "unknown endpoint" }]
  const result = await route_()
  return result === undefined || result === null ? [404, { error: "not found" }] : [200, result]
}

async function post(request: Request, route: string, root: string, configFile: string | undefined, session: Session, boundHost: string, port: number, user: User | undefined) {
  const headers = request.headers
  if (route === "/api/login" || route === "/api/logout") return login(request, route, session, boundHost, port)
  const why = refused(session, headers, boundHost, port) || (session.logins?.required() && user === undefined ? "log in first" : "")
  if (why) return answer(403, { error: why })
  const body = await readBody(request, MAX_BODY)
  if (body instanceof Response) return body
  try {
    const parsed: unknown = JSON.parse(body || "{}")
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new SyntaxError("the body must be a JSON object")
    const fields = parsed as Record<string, unknown>
    const cfg = await loadConfig(root, { configFile })
    if (user !== undefined) {
      // The recorded name is the logged-in one, never a typed one.
      fields.author = user.name
      const owner = route.endsWith("/withdraw") ? session.submitter(cfg, String(fields.file ?? "")) : undefined
      const denied = may(user, route, owner)
      if (denied) return answer(403, { error: denied })
    }
    const [code, payload] = await session.act(cfg, route, fields)
    return answer(code, payload)
  } catch (error) {
    if (!(error instanceof ConfigError || error instanceof SyntaxError || error instanceof TypeError)) throw error
    return answer(400, { error: error.message })
  }
}

/** Log in or out. No action token exists before a login, so the origin and the JSON body keep another web site out. */
async function login(request: Request, route: string, session: Session, boundHost: string, port: number) {
  const headers = request.headers
  const origin = headers.get("Origin")
  const json = (headers.get("Content-Type") ?? "").includes("application/json")
  if ((origin && !sameOrigins(boundHost, port, session.tls, session.names, headers.get("Host") ?? "").has(origin)) || !json)
    return answer(403, { error: "request from another origin" })
  const logins = session.logins
  if (route === "/api/logout" || logins === undefined) {
    logins?.logout(cookieOf(headers.get("Cookie") ?? ""))
    return answer(200, session.info(undefined), cookie(session, ""))
  }
  const body = await readBody(request, LOGIN_BODY)
  if (body instanceof Response) return body
  try {
    const parsed: unknown = JSON.parse(body || "{}")
    const fields = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {}
    const value = logins.login(String(fields.name ?? ""), String(fields.password ?? ""))
    return answer(200, session.info(logins.user(value)), cookie(session, value))
  } catch (error) {
    return answer(401, { error: error instanceof AuthError ? error.message : "wrong name or password" })
  }
}

/** The body, or the answer when its stated size is not a number from 0 to the limit. */
async function readBody(request: Request, limit: number) {
  const raw = (request.headers.get("Content-Length") ?? "0").trim()
  if (!/^\d+$/.test(raw)) return answer(400, { error: "Content-Length must be a number" })
  if (Number(raw) > limit) return answer(413, { error: "request too large" })
  return request.text()
}

/** A file of the page, from ui/ only, with a known type. */
function page(pathname: string) {
  const name = pathname === "/" || pathname === "" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "")
  const file = path.resolve(STATIC, name)
  const type = TYPES[path.extname(file)]
  if (!type || !existsSync(file) || !statSync(file).isFile() || !realpathSync(file).startsWith(realpathSync(STATIC) + path.sep))
    return answer(404, { error: "not found" })
  return new Response(Bun.file(file), { headers: secured(type) })
}

function answer(code: number, payload: unknown, setCookie?: string) {
  const headers = secured("application/json; charset=utf-8")
  if (setCookie !== undefined) headers.set("Set-Cookie", setCookie)
  return new Response(JSON.stringify(payload), { status: code, headers })
}

/** Every answer: no caching, a strict policy, and no other site may show the page inside its own. */
function secured(type: string) {
  return new Headers({
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Content-Security-Policy": POLICY,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  })
}

function cookie(session: Session, value: string) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; ${value ? `Max-Age=${TTL}` : "Max-Age=0"}${session.tls ? "; Secure" : ""}`
}

/** The command that opens a web address in the user's browser, on this system. */
function openCommand(url: string) {
  if (process.platform === "darwin") return ["open", url]
  if (process.platform === "win32") return ["cmd", "/c", "start", "", url]
  return ["xdg-open", url]
}
