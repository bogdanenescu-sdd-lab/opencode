import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { listProfiles, loadConfig, loadProfile, STACKS_DIR } from "../src/config.js"
import { isMapping } from "../src/yaml.js"
import { applies, load } from "../src/rules.js"
import { initProject } from "../src/scaffold.js"

// The stack packages: gen-harness's `generic` and `python-unittest` profiles as `sdd-stack-*` packages next to the
// engine (HX-12), and the web stacks' shared base taken out of its `quarkus-react-pg` (ST-0). Ported from gen-harness's
// test_stack (the profile side; its Quarkus gates come with that stack, ST-1).
const FIXTURES = path.join(import.meta.dir, "fixtures", "config")
const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function temp(prefix: string) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
  made.push(folder)
  return folder
}

function repository() {
  const root = temp("sdd-stack-")
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root })
  return root
}

describe("installed stacks", () => {
  test("generic, python-unittest and web-base are installed, and `sdd-harness profiles` lists them", () => {
    expect(listProfiles()).toEqual(expect.arrayContaining(["generic", "python-unittest", "web-base"]))
    const listed = Bun.spawnSync(["bun", CLI, "profiles"])
    expect(listed.stdout.toString().split("\n")).toEqual(expect.arrayContaining(["generic", "python-unittest", "web-base"]))
  })

  // The configuration gen-harness 1.14.2 gave the same project files (fixtures/config, recorded with the profile by
  // path), but with the profile named as an installed stack.
  test.each(["generic", "python-unittest"])("%s: the effective configuration of gen-harness's profile", async (name) => {
    const root = temp("sdd-stack-config-")
    cpSync(path.join(FIXTURES, name, ".harness"), path.join(root, ".harness"), { recursive: true })
    const file = path.join(root, ".harness", "project.yaml")
    writeFileSync(file, readFileSync(file, "utf8").replace(/^profile: .*$/m, `profile: ${name}`))
    const cfg = JSON.parse(JSON.stringify(await loadConfig(root)))
    const expected = await Bun.file(path.join(FIXTURES, name, "expected.json")).json()
    // What the packages change on purpose: the profile is named, not a path; the shared pipeline rules are the
    // package's own copy; the commands gen-harness allowed Claude Code (`Bash(...)`) are the worker agent's `shell`.
    expected.profile = name
    expected.scaffold.files["_reference/rules/pipelines.md"] = "rules/pipelines.md"
    if (name === "python-unittest") expected.adapters.opencode.shell = ["python3 -m unittest *", "git status *", "git diff *", "ls *"]
    expect(Object.fromEntries(Object.entries(cfg).filter(([key]) => !key.startsWith("_")))).toEqual(expected)
  })

  test("every package carries the same pipeline rules", () => {
    const rules = ["generic", "python-unittest", "web-base"].map((name) =>
      readFileSync(path.join(STACKS_DIR, `sdd-stack-${name}`, "profile", "rules", "pipelines.md"), "utf8"),
    )
    expect(new Set(rules).size).toBe(1)
  })
})

describe("the web base", () => {
  // Every setting of web-base is one of gen-harness's quarkus-react-pg (as recorded in fixtures/config), so a stack on
  // top of it can still give that configuration: values are equal, a list is a part of the recorded one in the same
  // order (the stack appends the rest), a mapping is part of the recorded mapping. Except what the base changes on
  // purpose, listed here.
  test("its settings are taken from gen-harness's quarkus-react-pg", async () => {
    const base = await loadProfile("web-base", "/")
    const recorded = await Bun.file(path.join(FIXTURES, "quarkus-react-pg", "expected.json")).json()
    const changed = {
      // Tests reach PostgreSQL and Keycloak through the environment instead of starting them (Dev Services); the
      // realm files are loaded into that Keycloak by the installed import script.
      "backlog_rules.always_locked": ["ci/scripts/keycloak-import.mjs"],
      "sandbox.env_allow": ["PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "KEYCLOAK_URL", "KEYCLOAK_ADMIN_USER", "KEYCLOAK_ADMIN_PASSWORD"],
      "gates.requires.suite": ["database", "identity provider"],
      "gates.requires.full": ["database", "identity provider"],
      "scaffold.files.ci/scripts/keycloak-import.mjs": ["missing"],
      // Checks that both can be reached; Node 26 LTS (gen-harness: 22 or 24).
      preflight: ["node 26", "database", "identity provider"],
    }
    expect(differences(base, recorded, "")).toEqual(Object.entries(changed).flatMap(([at, items]) => items.map((item) => `${at}: ${item}`)))
  })

  test("on its own: init writes its rules and the project validates", async () => {
    const root = repository()
    const written = await initProject(root, "web-base", "Shop", "", false, "example/model-1")
    expect(written).toEqual(
      expect.arrayContaining(["_reference/rules/ui.md", "_reference/rules/database.md", "_reference/rules/identity.md", "_reference/stack/dependency-cruiser.cjs"]),
    )
    const validate = Bun.spawnSync(["bun", CLI, "validate"], { cwd: root, env: { ...process.env, HOME: root } })
    expect([validate.exitCode, validate.stdout.toString()]).toEqual([0, expect.stringContaining("backlog OK")])
  })

  test("its topic rules load only for the tasks they are about", async () => {
    const root = repository()
    await initProject(root, "web-base", "Shop", "", false, "example/model-1")
    const cfg = await loadConfig(root)
    const loaded = (task: { kind: string; paths: string[]; topics?: string[] }) => load(root, cfg).filter((topic) => applies(topic, task)).map((topic) => topic.name).sort()
    expect(loaded({ kind: "implement", paths: ["app/src/main/java/com/acme/shop/orders/**"] })).toEqual([])
    expect(loaded({ kind: "ui", paths: ["web/src/features/orders/**"] })).toEqual(["ui"])
    expect(loaded({ kind: "implement", paths: ["deploy/keycloak/**"] })).toEqual(["identity"])
    expect(loaded({ kind: "implement", paths: ["db/**"], topics: ["database"] })).toEqual(["database"])
  })

  // Checked once by hand against Keycloak 26.4 (load, reload, a dev user's token, the filled client secret); here a
  // stand-in answers the four calls the script makes.
  test("the realm import loads realm files through Keycloak's admin API", async () => {
    const calls: string[] = []
    const bodies: Record<string, unknown>[] = []
    const keycloak = Bun.serve({
      port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        calls.push(`${request.method} ${url.pathname}`)
        if (url.pathname.endsWith("/openid-connect/token")) {
          const form = new URLSearchParams(await request.text())
          return form.get("password") === "admin-pw" ? Response.json({ access_token: "t" }) : new Response("", { status: 401 })
        }
        if (request.headers.get("authorization") !== "Bearer t") return new Response("", { status: 401 })
        if (request.method === "DELETE") return new Response("", { status: 404 })
        bodies.push((await request.json()) as Record<string, unknown>)
        return new Response("", { status: 201 })
      },
    })
    const root = repository()
    await initProject(root, "web-base", "Shop", "", false, "example/model-1")
    mkdirSync(path.join(root, "deploy", "keycloak"), { recursive: true })
    writeFileSync(path.join(root, "deploy", "keycloak", "realm.json"), '{"realm": "shop", "clients": [{"clientId": "api", "secret": "${API_SECRET}", "name": "${client_api}"}]}')
    writeFileSync(path.join(root, "deploy", "keycloak", "dev-realm.json"), '{"realm": "shop", "users": [{"username": "alice"}]}')
    // Not spawnSync: the stand-in answers from this process's event loop.
    const run = async (env: Record<string, string>) => {
      const child = Bun.spawn(["node", path.join("ci", "scripts", "keycloak-import.mjs")], {
        cwd: root,
        env: { PATH: process.env.PATH ?? "", KEYCLOAK_URL: `http://127.0.0.1:${keycloak.port}`, ...env },
        stdout: "pipe",
        stderr: "pipe",
      })
      return { exitCode: await child.exited, stdout: await new Response(child.stdout).text(), stderr: await new Response(child.stderr).text() }
    }
    try {
      const admin = { KEYCLOAK_ADMIN_USER: "admin", KEYCLOAK_ADMIN_PASSWORD: "admin-pw" }
      expect((await run({})).stderr).toContain("set KEYCLOAK_ADMIN_USER and KEYCLOAK_ADMIN_PASSWORD")
      expect((await run(admin)).stderr).toContain("realm.json: set API_SECRET")
      expect((await run({ ...admin, KEYCLOAK_ADMIN_PASSWORD: "wrong" })).stderr).toContain("login was refused (401)")
      calls.length = 0
      const done = await run({ ...admin, API_SECRET: 'quote"d' })
      expect([done.exitCode, done.stdout.toString()]).toEqual([0, "keycloak-import: realm.json loaded as realm shop\nkeycloak-import: dev-realm.json added to realm shop\n"])
      expect(calls).toEqual([
        "POST /realms/master/protocol/openid-connect/token",
        "DELETE /admin/realms/shop",
        "POST /admin/realms",
        "POST /admin/realms/shop/partialImport",
      ])
      // The secret is filled in as valid JSON; Keycloak's own lower-case `${...}` texts stay.
      expect(bodies[0]).toEqual({ realm: "shop", clients: [{ clientId: "api", secret: 'quote"d', name: "${client_api}" }] })
      expect(bodies[1]).toMatchObject({ realm: "shop", ifResourceExists: "OVERWRITE" })
    } finally {
      keycloak.stop(true)
    }
    const locked = await loadConfig(root)
    expect((locked.backlog_rules as Record<string, string[]>).always_locked).toContain("ci/scripts/keycloak-import.mjs")
  })

  test("a stack on top of it keeps the defaults, the base's lists and its own", async () => {
    const stacks = temp("sdd-stacks-")
    for (const name of ["generic", "web-base"]) cpSync(path.join(STACKS_DIR, `sdd-stack-${name}`), path.join(stacks, `sdd-stack-${name}`), { recursive: true })
    mkdirSync(path.join(stacks, "sdd-stack-web"))
    writeFileSync(
      path.join(stacks, "sdd-stack-web", "profile.yaml"),
      [
        "extends: web-base",
        "sandbox: {env_allow+: [QUARKUS_*]}",
        "gates:",
        "  plugins+: [\"catalog:stack_coherence\"]",
        "  plugin_gates+: [stack]",
        "  commands: {tests: 'mvn test', suite: 'mvn test', full: 'mvn verify'}",
        "preflight+: [{name: java, cmd: 'java -version'}]",
        "",
      ].join("\n"),
    )
    const root = repository()
    await initProject(root, "web", "Shop", "", false, "example/model-1", stacks)
    const cfg = await loadConfig(root, { stacksDir: stacks })
    const sandbox = cfg.sandbox as Record<string, string[]>
    expect(sandbox.env_allow).toEqual(expect.arrayContaining(["PATH", "HOME", "PGHOST", "KEYCLOAK_URL", "QUARKUS_*"]))
    const gates = cfg.gates as Record<string, string[]>
    expect(gates.plugin_gates).toEqual(["secrets", "pinned", "migrations", "realm", "cipipeline", "uistack", "coverage", "stack"])
    expect((cfg.preflight as { name: string }[]).map((check) => check.name)).toEqual(["node 26", "database", "identity provider", "java"])
  })
})

describe("init with an installed stack", () => {
  test("python-unittest: its rules land in the project and the project validates", async () => {
    const root = repository()
    const written = await initProject(root, "python-unittest", "Calculator", "calc", false, "example/model-1")
    expect(written).toEqual(expect.arrayContaining(["_reference/rules.md", "_reference/rules/tests.md", "_reference/rules/pipelines.md"]))
    const own = path.join(STACKS_DIR, "sdd-stack-python-unittest", "profile")
    expect(readFileSync(path.join(root, "_reference", "rules.md"), "utf8")).toBe(readFileSync(path.join(own, "rules.md"), "utf8"))
    expect(readFileSync(path.join(root, ".harness", "project.yaml"), "utf8")).toContain("\nprofile: python-unittest\n")
    expect(readFileSync(path.join(root, ".gitignore"), "utf8")).toContain("__pycache__/")
    const validate = Bun.spawnSync(["bun", CLI, "validate"], { cwd: root, env: { ...process.env, HOME: root } })
    expect([validate.exitCode, validate.stdout.toString()]).toEqual([0, expect.stringContaining("backlog OK")])
  })

  test("generic: the neutral rules and the pipeline rules", async () => {
    const root = repository()
    const written = await initProject(root, "generic", "Demo", "", false, "example/model-1")
    expect(written).toEqual(expect.arrayContaining(["_reference/rules.md", "_reference/rules/pipelines.md"]))
    expect(existsSync(path.join(root, "_reference", "rules", "tests.md"))).toBe(false)
  })

  test("a new stack package that extends generic works without an engine change", async () => {
    const stacks = temp("sdd-stacks-")
    cpSync(path.join(STACKS_DIR, "sdd-stack-generic"), path.join(stacks, "sdd-stack-generic"), { recursive: true })
    const mine = path.join(stacks, "sdd-stack-mine")
    mkdirSync(path.join(mine, "profile"), { recursive: true })
    writeFileSync(
      path.join(mine, "profile.yaml"),
      "extends: generic\ngates: {commands: {tests: 'make test {tests}'}}\nscaffold:\n  files: {_reference/rules.md: rules.md}\n",
    )
    writeFileSync(path.join(mine, "profile", "rules.md"), "# Rules of mine\n")
    expect(listProfiles(stacks)).toEqual(["generic", "mine"])
    const root = repository()
    await initProject(root, "mine", "Demo", "", false, "example/model-1", stacks)
    // Its own file from its own folder, generic's from generic's.
    expect(readFileSync(path.join(root, "_reference", "rules.md"), "utf8")).toBe("# Rules of mine\n")
    expect(readFileSync(path.join(root, "_reference", "rules", "pipelines.md"), "utf8")).toBe(
      readFileSync(path.join(stacks, "sdd-stack-generic", "profile", "rules", "pipelines.md"), "utf8"),
    )
    const cfg = await loadConfig(root, { stacksDir: stacks })
    expect(cfg).toMatchObject({ gates: { commands: { tests: "make test {tests}" } } })
  })

  test("a stack naming a file it does not have is refused before anything is written", async () => {
    const stacks = temp("sdd-stacks-")
    mkdirSync(path.join(stacks, "sdd-stack-broken"))
    writeFileSync(path.join(stacks, "sdd-stack-broken", "profile.yaml"), "scaffold:\n  files: {_reference/rules.md: rules.md}\n")
    const root = repository()
    await expect(initProject(root, "broken", "Demo", "", false, "example/model-1", stacks)).rejects.toThrow("scaffold file rules.md not found")
    expect(existsSync(path.join(root, ".harness"))).toBe(false)
  })
})

/** What `actual` (a profile) holds that `recorded` (an effective configuration) does not, as `path: item` lines. */
function differences(actual: unknown, recorded: unknown, at: string): string[] {
  if (isMapping(actual))
    return Object.entries(actual).flatMap(([key, value]) => {
      const name = key.replace(/\+$/, "")
      const here = at ? `${at}.${name}` : name
      // Sources of scaffold files are relative to the profile's own folder; the destinations must match.
      if (at === "scaffold.files") return isMapping(recorded) && name in recorded ? [] : [`${here}: missing`]
      return differences(value, isMapping(recorded) ? recorded[name] : undefined, here)
    })
  if (Array.isArray(actual)) {
    const list: unknown[] = Array.isArray(recorded) ? recorded : []
    const position = (item: unknown) => list.findIndex((other) => Bun.deepEquals(other, item))
    // A part of the recorded list in the same order; items it does not have are listed by name or value.
    const missing = actual.filter(
      (item, index) => position(item) === -1 || actual.slice(0, index).some((earlier) => position(earlier) > position(item)),
    )
    return missing.map((item) => `${at}: ${isMapping(item) && "name" in item ? String(item.name) : String(item)}`)
  }
  return Bun.deepEquals(actual, recorded) ? [] : [`${at}: ${String(actual)}`]
}
