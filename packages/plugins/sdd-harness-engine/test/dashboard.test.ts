import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { connect } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadConfig } from "../src/config.js"
import { hostAllowed, sameOrigins } from "../src/dashboard/actions.js"
import { add, AuthError, COOKIE, hashing, load, LOCK_SECONDS, Logins, MAX_FAILS, remove, TTL, usersPath, verify } from "../src/dashboard/auth.js"
import { cost, events, snapshot } from "../src/dashboard/readmodel.js"
import { detail, readable, readFile } from "../src/dashboard/runs.js"
import { Jobs } from "../src/dashboard/jobs.js"
import { makeServer } from "../src/dashboard/server.js"
import { initProject } from "../src/scaffold.js"
import { State } from "../src/state.js"

// `sdd-harness ui` (HX-15): the read models, the server, the accounts and the dashboard towards the network. Ported from
// gen-harness's test_ui.py, test_uiauth.py and test_dashboard_exposure.py; the page is gen-harness's own, so the JSON it
// reads keeps gen-harness's shapes.

const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")
const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

const BACKLOG = `version: 1
tasks:
  - id: CAL-01
    title: add
    phase: 1
    goal: add two numbers
    spec: [02_specs/output/calc.md#add]
    acceptance: [add works]
    paths: [calc.py, tests/**]
    tests: test_calc.py
    splittable: false
  - id: CAL-02
    title: never produces a test
    phase: 1
    goal: nothing
    spec: [02_specs/output/calc.md#add]
    acceptance: [x]
    paths: [other.py, tests/**]
    tests: test_other.py
    deps: [CAL-01]
    splittable: false
  - id: CAL-03
    title: waits for a draft
    phase: 2
    goal: g
    spec: [02_specs/output/draft.md#later]
    acceptance: [x]
    paths: [later.py, tests/**]
    tests: test_later.py
    deps: [CAL-01]
  - id: CAL-04
    title: behind the blocked one
    phase: 2
    goal: g
    spec: [02_specs/output/calc.md#add]
    acceptance: [x]
    paths: [never.py, tests/**]
    tests: test_never.py
    deps: [CAL-02]
`
const PATCH = [
  "diff --git a/calc.py b/calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/calc.py\n@@ -0,0 +1,2 @@\n+def add(a, b):\n+    return a + b\n",
  "diff --git a/tests/test_calc.py b/tests/test_calc.py\nnew file mode 100644\n--- /dev/null\n+++ b/tests/test_calc.py\n@@ -0,0 +1,7 @@\n+import unittest\n+from calc import add\n+\n+\n+class T(unittest.TestCase):\n+    def test_add(self):\n+        self.assertEqual(add(1, 2), 3)\n",
].join("")
const FILES: Record<string, string> = {
  "02_specs/output/calc.md": "Status: approved\n\n# Calc\n\n## Add {#add}\nadd returns the sum.\n",
  "02_specs/output/draft.md": "Status: draft\n\n# Later\n\n## Later {#later}\nnot agreed yet.\n",
  "tests/__init__.py": "",
}

/** A project made with `sdd-harness init`, its backlog, a scripted change for CAL-01, and (optionally) a dry run. */
async function project(build: boolean, backlog = BACKLOG) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-dash-")))
  made.push(folder)
  // HOME outside the project: tools write their caches there, which would be changes in the main checkout.
  const root = path.join(folder, "project")
  const env = { ...process.env, HOME: path.join(folder, "home") }
  mkdirSync(root)
  mkdirSync(env.HOME)
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, env })
  git("init", "-q", "-b", "main")
  await initProject(root, "python-unittest", "Fixture", "calc", false, "example/model-1")
  writeFileSync(path.join(root, "03_backlog", "backlog.yaml"), backlog)
  for (const [rel, text] of Object.entries(FILES)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  const fixtures = path.join(root, ".harness", "fixtures")
  mkdirSync(fixtures, { recursive: true })
  writeFileSync(path.join(fixtures, "CAL-01.patch"), PATCH)
  writeFileSync(path.join(fixtures, "CAL-01.usage.json"), JSON.stringify({ input_tokens: 1000, output_tokens: 500, cache_read_tokens: 9000, cost_usd: 0.25 }))
  Bun.spawnSync(["bun", CLI, "rules", "approve", "--by", "Tester"], { cwd: root, env })
  git("add", "-A")
  git("commit", "-qm", "baseline")
  if (build) Bun.spawnSync(["bun", CLI, "run", "--dry-run"], { cwd: root, env })
  return { root, cfg: await loadConfig(root), env }
}

describe("the read models", () => {
  const built = { root: "", cfg: {} as Record<string, unknown>, snap: {} as Awaited<ReturnType<typeof snapshot>> }
  const row = (id: string) => built.snap.tasks.find((task) => task.id === id)
  beforeAll(async () => {
    const made_ = await project(true)
    built.root = made_.root
    built.cfg = made_.cfg
    built.snap = await snapshot(made_.root, made_.cfg)
  }, 240_000)

  test("every task has the status a person would name", () => {
    expect(Object.fromEntries(built.snap.tasks.map((task) => [task.id, task.status]))).toEqual({ "CAL-01": "DONE", "CAL-02": "BLOCKED", "CAL-03": "WAITING", "CAL-04": "PENDING" })
    expect(row("CAL-02")?.reason).toContain("hastests")
    expect(row("CAL-03")?.waiting_for).toEqual(["02_specs/output/draft.md"])
    expect([row("CAL-02")?.attempts, row("CAL-02")?.ladder]).toEqual([5, 6])
  })

  test("phases, layers and totals", () => {
    const phases = Object.fromEntries(built.snap.phases.map((phase) => [phase.phase, phase]))
    expect([phases[1]?.DONE, phases[1]?.BLOCKED, phases[1]?.total]).toEqual([1, 1, 2])
    expect([phases[2]?.WAITING, phases[2]?.PENDING]).toEqual([1, 1])
    expect(["CAL-01", "CAL-02", "CAL-03", "CAL-04"].map((id) => row(id)?.layer)).toEqual([0, 1, 1, 2])
    expect(built.snap.usage.cost_usd).toBe(0.25)
    expect(built.snap.usage.tokens).toBe(1500)
    expect(built.snap.ledger.problems).toEqual([])
  })

  test("the five stages are reported", () => {
    const stages = Object.fromEntries(built.snap.stages.map((stage) => [stage.key, stage]))
    expect(Object.keys(stages)).toEqual(["requirements", "specs", "backlog", "build", "verify"])
    expect([stages.specs?.state, stages.specs?.detail]).toEqual(["partial", "1/2 file(s) approved"])
    expect([stages.backlog?.state, stages.backlog?.headline]).toEqual(["done", "4 task(s)"])
    expect(stages.build?.headline).toBe("1/4 task(s) done")
    expect(stages.verify?.detail).toContain("evidence record")
  })

  test("the run indicator follows the run lock without taking it", async () => {
    expect(built.snap.run).toEqual({ active: false, pid: 0, task: "" })
    const state = new State(path.join(built.root, ".harness", "state"))
    expect(state.acquireRunLock()).toBe(true)
    try {
      expect((await snapshot(built.root, built.cfg)).run.pid).toBe(process.pid)
    } finally {
      state.releaseRunLock()
    }
    expect((await snapshot(built.root, built.cfg)).run.active).toBe(false)
  })

  test("events can be followed from a line", () => {
    const first = events(built.root, built.cfg)
    expect(first.events[0]?.event).toBe("run_started")
    expect(first.events[0]).not.toHaveProperty("prev")
    expect(events(built.root, built.cfg, first.next)).toEqual({ next: first.next, events: [] })
    expect(events(built.root, built.cfg, first.next - 2).events.map((entry) => entry.line)).toEqual([first.next - 1, first.next])
  })

  test("cost is grouped by task, kind, step and model", async () => {
    const grouped = await cost(built.root, built.cfg)
    expect(grouped.task?.map((item) => [item.key, item.cost_usd, item.attempts])).toEqual([["CAL-01", 0.25, 1]])
    expect(grouped.step?.[0]?.key).toBe("implement")
    expect(Object.keys(grouped)).toEqual(["task", "kind", "step", "model"])
  })

  test("a task's detail lists its attempts with their gates and files", async () => {
    const blocked = await detail(built.root, built.cfg, "CAL-02")
    expect(blocked?.task).toMatchObject({ dependants: ["CAL-04"] })
    expect(blocked?.state.status).toBe("BLOCKED")
    const runs = (blocked?.attempts ?? []).filter((item) => "attempt" in item)
    expect(runs.map((item) => ("mode" in item ? item.mode : ""))).toEqual(["implement", "fix", "fix", "diagnose", "fix"])
    expect(runs.every((item) => "ok" in item && !item.ok && item.gates.at(-1)?.name === "hastests")).toBe(true)
    expect(runs[0]?.files).toContain("CONTEXT.md")
    const done = await detail(built.root, built.cfg, "CAL-01")
    expect(done?.attempts[0]).toMatchObject({ ok: true, usage: { cost_usd: 0.25 } })
    expect(await detail(built.root, built.cfg, "NOPE-99")).toBeUndefined()
  })

  test("only known files inside the run folder are served", () => {
    const read = (...args: [string, string, string]) => readFile(built.root, built.cfg, ...args)
    expect(read("CAL-01", "attempt-1-implement", "CONTEXT.md")?.text).toContain("# Task CAL-01")
    for (const args of [
      ["CAL-01", "..", "CONTEXT.md"],
      ["..", "attempt-1-implement", "CONTEXT.md"],
      ["CAL-01", "attempt-1-implement", "result.json"],
      ["CAL-01", "attempt-1-implement", "../../../project.yaml"],
      ["CAL-01", "no-such-run", "CONTEXT.md"],
    ] as [string, string, string][])
      expect(read(...args)).toBeUndefined()
  })

  test("a transcript becomes readable steps", () => {
    const lines = [
      { type: "assistant", message: { content: [{ type: "text", text: "reading the spec" }, { type: "tool_use", name: "Write", input: { file_path: "calc.py" } }] } },
      { type: "user", message: { content: [{ type: "tool_result", content: "ok" }] } },
      { type: "item.completed", item: { type: "command_execution", command: "ls" } },
      { type: "text", part: { text: "done thinking" } },
      { type: "error", error: { message: "rate limit" } },
      { type: "result", subtype: "success", result: "TASK_DONE CAL-01" },
    ]
    const steps = readable(`plain output line\n${lines.map((line) => JSON.stringify(line)).join("\n")}`)
    expect(steps.map((step) => step.kind)).toEqual(["output", "says", "calls", "result", "calls", "says", "error", "end"])
    expect(steps[2]?.text).toBe('Write  {"file_path": "calc.py"}')
    expect(steps.at(-1)?.text).toBe("TASK_DONE CAL-01")
  })

  test("a backlog that does not load is shown as a problem", async () => {
    const broken = await project(false, "version: 1\ntasks:\n  - id: A-01\n    title: t\n    phase: 1\n    goal: g\n    bogus: 1\n")
    const backlog = (await snapshot(broken.root, broken.cfg)).stages.find((stage) => stage.key === "backlog")
    expect(backlog?.state).toBe("problem")
    expect(backlog?.problems?.[0]).toContain("unknown field")
  }, 60_000)
})

/** One request as a browser would send it, through a raw socket so the Host and other headers are exactly these. */
async function call(port: number, request: { method?: string; path: string; host?: string; headers?: Record<string, string>; body?: string; length?: string }) {
  const body = request.body ?? ""
  const head = [
    `${request.method ?? (request.body === undefined ? "GET" : "POST")} ${request.path} HTTP/1.1`,
    `Host: ${request.host ?? `127.0.0.1:${port}`}`,
    "Connection: close",
    ...Object.entries(request.headers ?? {}).map(([key, value]) => `${key}: ${value}`),
    ...(request.body !== undefined || request.length !== undefined ? [`Content-Length: ${request.length ?? Buffer.byteLength(body)}`] : []),
  ].join("\r\n")
  const raw = await new Promise<string>((resolve) => {
    const chunks: Buffer[] = []
    // Written without ending: the answer comes before the server closes the connection (Connection: close).
    const socket = connect(port, "127.0.0.1", () => socket.write(`${head}\r\n\r\n${body}`))
    socket.on("data", (chunk) => chunks.push(chunk))
    socket.on("error", () => resolve(Buffer.concat(chunks).toString()))
    socket.on("close", () => resolve(Buffer.concat(chunks).toString()))
  })
  const [top = "", ...rest] = raw.split("\r\n\r\n")
  const [status = "", ...lines] = top.split("\r\n")
  const headers = new Map(lines.map((line) => [line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]))
  const text = rest.join("\r\n\r\n")
  // A chunked answer: the JSON is between the chunk sizes.
  const json = headers.get("transfer-encoding") === "chunked" ? text.split("\r\n").filter((_, index) => index % 2 === 1).join("") : text
  return { code: Number(status.split(" ")[1] ?? 0), headers, text: json, raw }
}

describe("the server", () => {
  const live = { root: "", port: 0, stop: () => {} }
  beforeAll(async () => {
    const built = await project(true)
    const running = await makeServer(built.root, { port: 0 })
    Object.assign(live, { root: built.root, port: running.port, stop: running.stop })
  }, 240_000)
  afterAll(() => live.stop())

  test("the page and its files are served with a strict policy", async () => {
    for (const [file, kind] of [["/", "text/html"], ["/app.js", "text/javascript"], ["/style.css", "text/css"]] as const) {
      const answer = await call(live.port, { path: file })
      expect([file, answer.code, answer.headers.get("content-type")?.startsWith(kind)]).toEqual([file, 200, true])
      expect(answer.headers.get("content-security-policy")).toContain("default-src 'self'")
    }
    expect((await call(live.port, { path: "/" })).text).not.toContain("<script>")
  })

  test("the API answers and reads the project fresh each time", async () => {
    const json = async (file: string) => JSON.parse((await call(live.port, { path: file })).text)
    expect((await json("/api/snapshot")).counts.DONE).toBe(1)
    new State(path.join(live.root, ".harness", "state")).set("CAL-03", { status: "BLOCKED", reason: "by hand" })
    expect((await json("/api/snapshot")).counts.BLOCKED).toBe(2)
    expect((await json("/api/task?id=CAL-01")).task.title).toBe("add")
    expect((await json("/api/file?id=CAL-01&run=attempt-1-implement&name=CONTEXT.md")).text).toContain("# Task CAL-01")
    expect((await json("/api/events?after=0")).next).toBeGreaterThan(0)
    expect(await json("/api/cost")).toHaveProperty("task")
  })

  test("nothing outside the page and the run folders can be fetched", async () => {
    for (const file of ["/..%2f..%2fcli.ts", "/../cli.ts", "/server.ts", "/api/nope", "/api/task?id=../../etc", "/api/file?id=CAL-01&run=..&name=CONTEXT.md", "/api/file?id=CAL-01&run=attempt-1-implement&name=state.json"])
      expect([file, (await call(live.port, { path: file })).code]).toEqual([file, 404])
  })

  test("a read-only dashboard refuses every change", async () => {
    expect(JSON.parse((await call(live.port, { path: "/api/session" })).text)).toEqual({ actions: false, dry_run: false, token: "", login_required: false, user: null })
    for (const file of ["/api/requirements", "/api/approve", "/api/build/start", "/api/snapshot"])
      expect([file, (await call(live.port, { path: file, body: "{}", headers: { "Content-Type": "application/json" } })).code]).toEqual([file, 403])
  })

  test("a broken configuration is reported, not fatal", async () => {
    const config = path.join(live.root, ".harness", "project.yaml")
    const good = readFileSync(config, "utf8")
    try {
      writeFileSync(config, `${good}\nno_such_setting: 1\n`)
      const answer = await call(live.port, { path: "/api/snapshot" })
      expect(answer.code).toBe(500)
      expect(JSON.parse(answer.text).error).toContain("no_such_setting")
    } finally {
      writeFileSync(config, good)
    }
    expect((await call(live.port, { path: "/api/snapshot" })).code).toBe(200)
  })

  test("without a browser opener the command still serves, and says to open the address", async () => {
    const bin = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-dash-bin-")))
    made.push(bin)
    // A PATH with bun and git only, as on a server without a desktop.
    for (const tool of ["bun", "git"]) symlinkSync(Bun.which(tool) ?? tool, path.join(bin, tool))
    const child = Bun.spawn([process.execPath, CLI, "ui", "--port", "0"], { cwd: live.root, env: { ...process.env, PATH: bin }, stdout: "pipe", stderr: "pipe" })
    const reader = child.stdout.getReader()
    const seen: string[] = []
    while (!seen.join("").includes("open the address above")) {
      const chunk = await reader.read()
      if (chunk.done) break
      seen.push(new TextDecoder().decode(chunk.value))
    }
    child.kill("SIGTERM")
    expect(await child.exited).toBe(0)
    expect(seen.join("")).toContain("harness ui: http://127.0.0.1:")
    expect(seen.join("")).toContain("open the address above in a browser")
  })

  test("the command refuses a folder that is not a project", () => {
    const empty = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-dash-none-")))
    made.push(empty)
    const done = Bun.spawnSync(["bun", CLI, "--project", empty, "ui", "--no-open", "--port", "0"], { timeout: 20_000 })
    expect([done.exitCode, done.stderr.toString()]).toEqual([2, expect.stringContaining("harness init")])
  })
})

describe("background jobs", () => {
  test("a build starts as the harness's own command, is found running, and stops", async () => {
    const built = await project(false)
    const jobs = new Jobs(built.root, ".harness/state", undefined, true)
    expect(jobs.anyRunning()).toBe("")
    const started = jobs.start("build")
    expect(started.running).toBe(true)
    // Another dashboard finds it through its job file.
    expect(new Jobs(built.root, ".harness/state").anyRunning()).toBe("build")
    const stopped = await jobs.stop("build")
    expect(stopped.running).toBe(false)
    expect(stopped.log[0]).toBe("$ harness run --dry-run")
    expect(() => jobs.start("deploy")).toThrow("unknown job deploy")
  }, 60_000)
})

describe("accounts", () => {
  const rounds = hashing.rounds
  beforeAll(() => {
    hashing.rounds = 1000
  })
  afterAll(() => {
    hashing.rounds = rounds
  })
  const file = () => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-users-")))
    made.push(folder)
    return path.join(folder, "state", "users.json")
  }

  test("passwords are stored hashed and checked", () => {
    const users = file()
    add(users, "Ana Pop", "correct horse battery", "approver")
    expect(readFileSync(users, "utf8")).not.toContain("correct horse")
    expect(verify(users, "Ana Pop", "correct horse battery")).toEqual({ name: "Ana Pop", role: "approver" })
    expect(verify(users, "Ana Pop", "wrong password")).toBeUndefined()
    expect(verify(users, "Nobody", "correct horse battery")).toBeUndefined()
    for (const bad of [["x", "long enough password", "approver"], ["Dan", "short", "approver"], ["Dan", "long enough password", "admin"]] as const)
      expect(() => add(users, bad[0], bad[1], bad[2])).toThrow(AuthError)
  })

  test("an accounts file gen-harness wrote still works", () => {
    const users = file()
    mkdirSync(path.dirname(users), { recursive: true })
    copyFileSync(path.join(import.meta.dir, "fixtures", "dashboard", "users.json"), users)
    expect(verify(users, "Ana Pop", "correct horse battery")).toEqual({ name: "Ana Pop", role: "approver" })
    expect(verify(users, "Dan", "submitter password 1")).toEqual({ name: "Dan", role: "submitter" })
    expect(verify(users, "Dan", "correct horse battery")).toBeUndefined()
    // And an account added now is written the way gen-harness writes one.
    add(users, "Eve", "another long password", "submitter")
    expect(Object.keys(load(users))).toEqual(["Ana Pop", "Dan", "Eve"])
    expect(Object.keys(load(users).Eve ?? {}).sort()).toEqual(["hash", "role", "rounds", "salt"])
  })

  test("wrong passwords lock the name, and logins expire", () => {
    const users = file()
    add(users, "Ana", "correct horse battery", "approver")
    const clock = { now: 1000 }
    const logins = new Logins(users, () => clock.now)
    for (const _ of Array.from({ length: MAX_FAILS })) expect(() => logins.login("Ana", "nope nope nope")).toThrow(AuthError)
    expect(() => logins.login("Ana", "correct horse battery")).toThrow("too many")
    clock.now += LOCK_SECONDS + 1
    const cookie = logins.login("Ana", "correct horse battery")
    expect(logins.user(cookie)?.name).toBe("Ana")
    clock.now += TTL + 1
    expect(logins.user(cookie)).toBeUndefined()
    const again = logins.login("Ana", "correct horse battery")
    remove(users, "Ana")
    expect(logins.user(again)).toBeUndefined()
  })

  test("the command manages accounts, and the file is private and out of git", async () => {
    const built = await project(false)
    const users = (...args: string[]) => Bun.spawnSync(["bun", CLI, "users", ...args], { cwd: built.root, env: built.env, stdin: Buffer.from("a long password here\n") })
    expect(users("add", "Dan", "--role", "approver", "--password-stdin").exitCode).toBe(0)
    const file_ = usersPath(built.root, built.cfg)
    expect(load(file_).Dan?.role).toBe("approver")
    expect(statSync(file_).mode & 0o077).toBe(0)
    expect(Bun.spawnSync(["git", "status", "--porcelain"], { cwd: built.root }).stdout.toString().trim()).toBe("")
    expect(users("list").stdout.toString()).toContain("Dan")
    expect(users("remove", "Dan").exitCode).toBe(0)
    expect(users("remove", "Dan").exitCode).toBe(2)
    expect(new State(path.join(built.root, ".harness", "state")).entries().filter((entry) => entry.event === "accounts_changed").map((entry) => entry.change)).toEqual(["saved", "removed"])
  }, 60_000)
})

describe("a dashboard with accounts", () => {
  const live = { root: "", port: 0, stop: () => {}, cfg: {} as Record<string, unknown> }
  const rounds = hashing.rounds
  beforeAll(async () => {
    hashing.rounds = 1000
    const built = await project(false)
    add(usersPath(built.root, built.cfg), "Ana", "approver password 1", "approver")
    add(usersPath(built.root, built.cfg), "Dan", "submitter password 1", "submitter")
    const running = await makeServer(built.root, { port: 0, actions: true, dryRun: true })
    Object.assign(live, { root: built.root, port: running.port, stop: running.stop, cfg: built.cfg })
  }, 60_000)
  afterAll(() => {
    live.stop()
    hashing.rounds = rounds
  })
  const json = { "Content-Type": "application/json" }
  const login = async (name: string, password: string) => {
    const answer = await call(live.port, { path: "/api/login", body: JSON.stringify({ name, password }), headers: json })
    expect(answer.code).toBe(200)
    const set = answer.headers.get("set-cookie") ?? ""
    expect(set).toContain("HttpOnly")
    expect(set).toContain("SameSite=Strict")
    return { cookie: `${COOKIE}=${set.split(";")[0]?.split("=").slice(1).join("=")}`, token: String(JSON.parse(answer.text).token) }
  }

  test("nothing is shown, and no token is given, before a login", async () => {
    const session = JSON.parse((await call(live.port, { path: "/api/session" })).text)
    expect([session.login_required, session.user, session.token]).toEqual([true, null, ""])
    for (const file of ["/api/snapshot", "/api/plan", "/api/task?id=CAL-01", "/api/events?after=0"]) expect([file, (await call(live.port, { path: file })).code]).toEqual([file, 401])
    expect((await call(live.port, { path: "/api/login", body: '{"name": "Ana", "password": "wrong wrong wrong"}', headers: json })).code).toBe(401)
  })

  test("the recorded name is the account's, not what was typed", async () => {
    const dan = await login("Dan", "submitter password 1")
    expect((await call(live.port, { path: "/api/snapshot", headers: { Cookie: dan.cookie } })).code).toBe(200)
    const body = JSON.stringify({ kind: "business", title: "Export invoices", author: "Someone Else", body: "Accountants export invoices as CSV each month." })
    const answer = await call(live.port, { path: "/api/requirements", body, headers: { ...json, Cookie: dan.cookie, "X-Harness-Token": dan.token } })
    expect(answer.code).toBe(200)
    const submitted = new State(path.join(live.root, ".harness", "state")).entries().filter((entry) => entry.event === "requirement_submitted")
    expect(submitted.at(-1)?.by).toBe("Dan")
  })

  test("an approval needs an approver", async () => {
    const dan = await login("Dan", "submitter password 1")
    for (const file of ["/api/approve", "/api/rules/approve", "/api/build/start", "/api/plan/start"]) {
      const answer = await call(live.port, { path: file, body: '{"author": "Ana"}', headers: { ...json, Cookie: dan.cookie, "X-Harness-Token": dan.token } })
      expect([file, answer.code, JSON.parse(answer.text).error]).toEqual([file, 403, expect.stringContaining("needs an approver")])
    }
    const ana = await login("Ana", "approver password 1")
    expect((await call(live.port, { path: "/api/rules/approve", body: "{}", headers: { ...json, Cookie: ana.cookie, "X-Harness-Token": ana.token } })).code).not.toBe(403)
    expect((await call(live.port, { path: "/api/approve", body: "{}", headers: { ...json, Cookie: ana.cookie, "X-Harness-Token": "wrong-token" } })).code).toBe(403)
  })

  test("logging out ends the login", async () => {
    const ana = await login("Ana", "approver password 1")
    expect((await call(live.port, { path: "/api/logout", body: "{}", headers: { ...json, Cookie: ana.cookie } })).code).toBe(200)
    expect((await call(live.port, { path: "/api/snapshot", headers: { Cookie: ana.cookie } })).code).toBe(401)
  })

  test("a login from another origin is refused", async () => {
    const answer = await call(live.port, { path: "/api/login", body: '{"name": "Ana", "password": "approver password 1"}', headers: { ...json, Origin: "http://evil.example" } })
    expect(answer.code).toBe(403)
  })

  test("no other site may show the page in a frame", async () => {
    for (const file of ["/", "/api/session"]) {
      const answer = await call(live.port, { path: file })
      expect(answer.code).toBe(200)
      expect(answer.headers.get("content-security-policy")).toContain("frame-ancestors 'none'")
      expect(answer.headers.get("x-frame-options")).toBe("DENY")
    }
  })

  test("a body is read only up to its stated size", async () => {
    for (const size of ["-1", "abc", "1e3", "-4096"]) {
      const answer = await call(live.port, { path: "/api/login", headers: json, length: size, body: "x".repeat(100_000) })
      expect([size, answer.raw === "" || answer.code === 400]).toEqual([size, true])
    }
    expect((await call(live.port, { path: "/api/login", headers: json, body: "x".repeat(5000) })).code).toBe(413)
    expect((await call(live.port, { path: "/api/login", headers: json, body: '{"name": "Ana", "password": "wrong!"}' })).code).toBe(401)
  })

  test("only this machine is answered", async () => {
    expect((await call(live.port, { path: "/api/session" })).code).toBe(200)
    expect((await call(live.port, { path: "/api/session", host: `localhost:${live.port}` })).code).toBe(200)
    for (const host of [`evil.example:${live.port}`, "127.0.0.1:1", "127.0.0.1", `harness.example:${live.port}`])
      expect([host, (await call(live.port, { path: "/api/session", host })).code]).toEqual([host, 403])
  })
})

describe("a dashboard on every address", () => {
  const live = { port: 0, stop: () => {} }
  const rounds = hashing.rounds
  beforeAll(async () => {
    hashing.rounds = 1000
    const built = await project(false)
    add(usersPath(built.root, built.cfg), "Ana", "approver password 1", "approver")
    const running = await makeServer(built.root, { host: "0.0.0.0", port: 0, actions: true, dryRun: true, names: ["harness.example"] })
    Object.assign(live, { port: running.port, stop: running.stop })
  }, 60_000)
  afterAll(() => {
    live.stop()
    hashing.rounds = rounds
  })
  const login = async (host: string, origin?: string) =>
    (
      await call(live.port, {
        path: "/api/login",
        host,
        body: '{"name": "Ana", "password": "approver password 1"}',
        headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      })
    ).code

  test("a browser can log in at the address it used", async () => {
    for (const host of [`192.168.1.20:${live.port}`, `harness.example:${live.port}`, `[fe80::1]:${live.port}`]) expect([host, await login(host, `http://${host}`)]).toEqual([host, 200])
  })

  test("a foreign name or origin is refused", async () => {
    const mine = `192.168.1.20:${live.port}`
    // A name pointed at this server.
    expect((await call(live.port, { path: "/api/session", host: `evil.example:${live.port}` })).code).toBe(403)
    expect(await login(`evil.example:${live.port}`, `http://evil.example:${live.port}`)).toBe(403)
    expect(await login(mine, "http://evil.example")).toBe(403)
    // Another scheme is another origin.
    expect(await login(mine, `https://${mine}`)).toBe(403)
    // Another port.
    expect((await call(live.port, { path: "/api/session", host: "192.168.1.20:1" })).code).toBe(403)
  })
})

describe("which addresses and origins are this server", () => {
  test("addresses", () => {
    expect(hostAllowed("10.0.0.5:8787", "10.0.0.5", 8787)).toBe(true)
    expect(hostAllowed("Harness.Example:8787", "10.0.0.5", 8787, ["harness.example"])).toBe(true)
    // Listening on one address: only that one.
    expect(hostAllowed("10.0.0.6:8787", "10.0.0.5", 8787)).toBe(false)
    expect(hostAllowed("evil.example:8787", "10.0.0.5", 8787)).toBe(false)
    expect(hostAllowed("10.0.0.6:8787", "0.0.0.0", 8787)).toBe(true)
    expect(hostAllowed("[2001:db8::1]:8787", "::", 8787)).toBe(true)
    expect(hostAllowed("evil.example:8787", "0.0.0.0", 8787)).toBe(false)
    expect(hostAllowed("", "0.0.0.0", 8787)).toBe(false)
  })

  test("origins that may act", () => {
    expect(sameOrigins("127.0.0.1", 8787)).toEqual(new Set(["http://127.0.0.1:8787", "http://localhost:8787", "http://[::1]:8787"]))
    expect(sameOrigins("10.0.0.5", 8787, true, ["harness.example"])).toEqual(new Set(["https://10.0.0.5:8787", "https://harness.example:8787"]))
    expect(sameOrigins("0.0.0.0", 8787, false, [], "10.0.0.6:8787")).toEqual(new Set(["http://10.0.0.6:8787"]))
  })
})
