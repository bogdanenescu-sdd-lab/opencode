import { afterAll, describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { command, hidden, writable } from "../src/confine.js"
import { ExecEnv, TIMEOUT_CODE } from "../src/execenv.js"
import { GitError } from "../src/git.js"
import { Git } from "../src/gitops.js"
import { commit, tree } from "../src/judged.js"
import { breaches, snapshot, STATE_FILES } from "../src/tripwire.js"
import { make, workDir } from "../src/workspace.js"

// Every call gen-harness 1.14.2's own tests made to the sandbox presets and to the containment verdict, with its result
// (script/record-isolation-samples.py). Folders the tests made are <tmp1>, <tmp2>, ...; the replay makes its own.
interface Sample {
  fn: string
  args?: unknown[]
  result: unknown
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  ledger?: string[]
}

const SAMPLES: Sample[] = readFileSync(path.join(import.meta.dir, "fixtures", "isolation", "samples.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line))

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function folder(prefix = "sdd-iso-") {
  const out = mkdtempSync(path.join(tmpdir(), prefix))
  made.push(out)
  return out
}

/**
 * A fresh folder for each <tmpN> of the sample, and the system's own places for the other placeholders. A folder the
 * sample never shows behind macOS's /private was made in the home folder, whose path is already resolved.
 */
function places(sample: Sample, home: string) {
  const text = JSON.stringify(sample)
  const numbered = [...new Set(text.match(/<tmp\d+>/g) ?? [])].map((name) => [name, text.includes(`/private${name}`) ? folder() : realpathSync(folder())] as const)
  return new Map<string, string>([...numbered, ["<systmp>", tmpdir().replace(/\/+$/, "")], ["<slashtmp>", "/tmp"], ["<home>", home]])
}

function fill<T>(value: T, map: Map<string, string>): T {
  let text = JSON.stringify(value)
  for (const [name, real] of map) text = text.replaceAll(name, real)
  return JSON.parse(text)
}

function placeholders(value: unknown, map: Map<string, string>) {
  let text = JSON.stringify(value)
  for (const [name, real] of [...map].sort((a, b) => b[1].length - a[1].length)) text = text.replaceAll(real, name)
  return JSON.parse(text)
}

/**
 * Makes the read_deny places the recorded result shows as present (gen-harness's machine had them): a folder when
 * bubblewrap hid it with a tmpfs, or when it is in the home folder, else a file.
 */
function plant(readDeny: string[], project: string, expected: string, map: Map<string, string>) {
  for (const entry of readDeny) {
    if (entry.includes("{project}") && !project) continue
    const named = entry.replaceAll("{project}", project).replace(/^~/, "<home>")
    if (!expected.includes(`${named}"`) && !expected.includes(`${named} `) && !expected.includes(`${named}\\"`)) continue
    const real = fill(named, map)
    if (existsSync(real)) continue
    if (named.startsWith("<home>") || expected.includes(`--tmpfs ${named}`)) mkdirSync(real, { recursive: true })
    else {
      mkdirSync(path.dirname(real), { recursive: true })
      writeFileSync(real, "")
    }
  }
}

const CONFINE = SAMPLES.filter((sample) => sample.fn.startsWith("confine."))
const BREACHES = SAMPLES.filter((sample) => sample.fn === "tripwire.breaches")

describe("confine samples", () => {
  // Recorded on macOS, where the temporary folder and /tmp are two places and `auto` is seatbelt.
  test.skipIf(process.platform !== "darwin").each(CONFINE.map((sample, index) => [index, sample.fn, sample] as const))(
    "%d %s",
    (_index, _fn, sample) => {
      const home = realpathSync(folder("sdd-home-"))
      const map = places(sample, home)
      const args = fill(sample.args ?? [], map)
      const saved = process.env.HOME
      process.env.HOME = home
      try {
        const expected = JSON.stringify(sample.result)
        if (sample.fn === "confine.hidden") plant(sample.args?.[0] as string[], String(sample.args?.[1]), expected, map)
        if (sample.fn === "confine.command") plant((sample.args?.[5] as string[]) ?? [], String(sample.args?.[6] ?? ""), expected, map)
        const result =
          sample.fn === "confine.writable"
            ? writable(args[0] as string, args[1] as string[])
            : sample.fn === "confine.hidden"
              ? hidden(args[0] as string[], args[1] as string, args[2] as string)
              : command(
                  args[0] as string,
                  args[1] as string,
                  args[2] as string,
                  args[3] as string[],
                  args[4] as boolean,
                  (args[5] as string[]) ?? [],
                  (args[6] as string) ?? "",
                )
        expect(placeholders(result, map)).toEqual(sample.result)
      } finally {
        if (saved === undefined) delete process.env.HOME
        else process.env.HOME = saved
      }
    },
  )
})

describe("containment samples", () => {
  test.each(BREACHES.map((sample, index) => [index, sample] as const))("%d", async (_index, sample) => {
    const map = places(sample, folder("sdd-home-"))
    const before = fill(sample.before ?? {}, map)
    const after = fill(sample.after ?? {}, map)
    const gitDir = String(before._git_dir)
    mkdirSync(gitDir, { recursive: true })
    const stateDir = folder()
    writeFileSync(path.join(stateDir, "ledger.jsonl"), (sample.ledger ?? []).join(""))
    expect(await breaches(before, after, stateDir)).toEqual(sample.result as string[])
    // Inbox commits nothing accounts for are set aside for the next run.
    const queued = (after["inbox branch"] as string[]).filter((sha) => !(before["inbox branch"] as string[]).includes(sha))
    const refused = path.join(gitDir, "harness-inbox-refused")
    if ((sample.result as string[]).some((name) => name.startsWith("inbox branch"))) expect(readFileSync(refused, "utf8").split("\n").filter(Boolean)).toEqual(queued.sort())
  })
})

/** A repository with one commit holding README.md. */
function repository() {
  const root = folder()
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root })
  git("init", "-q", "-b", "main")
  writeFileSync(path.join(root, "README.md"), "hello\n")
  git("add", "-A")
  git("commit", "-q", "-m", "baseline")
  return { root, git, main: new Git(root, { userName: "harness", userEmail: "harness@localhost" }) }
}

describe("state folder watch", () => {
  test("a file planted in the state folder is a breach (findings.md 2)", async () => {
    const repo = repository()
    const stateDir = folder()
    const before = snapshot(repo.main, stateDir, true)
    writeFileSync(path.join(stateDir, "approvals.json"), "{}")
    expect(await breaches(before, snapshot(repo.main, stateDir, true), stateDir)).toEqual([STATE_FILES])
  })

  test("the harness's own locks, save files and jobs are not", async () => {
    const repo = repository()
    const stateDir = folder()
    const before = snapshot(repo.main, stateDir, true)
    writeFileSync(path.join(stateDir, "run.lock"), "1")
    writeFileSync(path.join(stateDir, ".state.abc.json"), "{}")
    mkdirSync(path.join(stateDir, "jobs"))
    writeFileSync(path.join(stateDir, "jobs", "plan.json"), "{}")
    expect(await breaches(before, snapshot(repo.main, stateDir, true), stateDir)).toEqual([])
  })
})

describe("git", () => {
  test("a reset without clean roots keeps untracked files; with a root it cleans only there", () => {
    const repo = repository()
    mkdirSync(path.join(repo.root, "src"))
    writeFileSync(path.join(repo.root, "README.md"), "changed\n")
    writeFileSync(path.join(repo.root, "notes.txt"), "mine\n")
    writeFileSync(path.join(repo.root, "src", "new.ts"), "x\n")
    const head = repo.main.head()
    repo.main.resetTo(head)
    expect(readFileSync(path.join(repo.root, "README.md"), "utf8")).toBe("hello\n")
    expect(existsSync(path.join(repo.root, "notes.txt"))).toBe(true)
    expect(existsSync(path.join(repo.root, "src", "new.ts"))).toBe(true)
    repo.main.resetTo(head, ["src"])
    expect(existsSync(path.join(repo.root, "notes.txt"))).toBe(true)
    expect(existsSync(path.join(repo.root, "src", "new.ts"))).toBe(false)
  })

  test("the repository's hooks never run", () => {
    const repo = repository()
    const marker = path.join(repo.root, "..", `${path.basename(repo.root)}.hooked`)
    made.push(marker)
    const hook = path.join(repo.root, ".git", "hooks", "pre-commit")
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`)
    chmodSync(hook, 0o755)
    writeFileSync(path.join(repo.root, "a.txt"), "a\n")
    repo.main.commitAll("task")
    expect(existsSync(marker)).toBe(false)
    expect(repo.main.status()).toBe("")
  })

  test("commitPaths commits exactly the paths given", () => {
    const repo = repository()
    writeFileSync(path.join(repo.root, "a.txt"), "a\n")
    writeFileSync(path.join(repo.root, "b.txt"), "b\n")
    const sha = repo.main.commitPaths("only a", ["a.txt", "missing.txt"])
    expect(repo.main.changedInCommit(sha)).toEqual(["a.txt"])
    expect(repo.main.status()).toBe("?? b.txt\n")
  })

  test("the inbox is applied between tasks; a commit the guard refuses is set aside once", async () => {
    const repo = repository()
    repo.main.commitToBranch("inbox", "person's fix", { "docs/note.md": "note\n" })
    repo.main.commitToBranch("inbox", "touches the rules", { "rules/r.md": "changed\n" })
    // Committed beside the checkout: nothing in it changed.
    expect(repo.main.status()).toBe("")
    expect(repo.main.pendingInbox()).toEqual(["person's fix", "touches the rules"])
    repo.main.inboxGuard = (files) => files.filter((file) => file.startsWith("rules/"))
    expect(await repo.main.applyInbox()).toHaveLength(1)
    expect(readFileSync(path.join(repo.root, "docs", "note.md"), "utf8")).toBe("note\n")
    expect(repo.main.inboxRefused.map((entry) => entry[1])).toEqual([["rules/r.md"]])
    expect(existsSync(path.join(repo.root, "rules"))).toBe(false)
    expect(await repo.main.applyInbox()).toEqual([])
    expect(repo.main.pendingInbox()).toEqual([])
  })
})

describe("worktree", () => {
  test("a task works in its own worktree; only its commit reaches the main checkout", () => {
    const repo = repository()
    const work = folder()
    const workspace = make(repo.root, repo.main, { isolation: { work_dir: work } }, "T/1")
    expect(workspace.path).toBe(path.join(work, "T_1"))
    workspace.open(repo.main.head())
    writeFileSync(path.join(workspace.path, "made.txt"), "x\n")
    expect(existsSync(path.join(repo.root, "made.txt"))).toBe(false)
    const head = commit(workspace, "task T/1", tree(workspace.path), [])
    expect(repo.main.head()).toBe(head)
    expect(readFileSync(path.join(repo.root, "made.txt"), "utf8")).toBe("x\n")
    workspace.close()
    expect(existsSync(workspace.path)).toBe(false)
    expect(existsSync(work)).toBe(false)
  })

  test("a reset drops everything the attempt left, ignored files included", () => {
    const repo = repository()
    const workspace = make(repo.root, repo.main, { isolation: { work_dir: folder() } }, "T-2")
    const head = repo.main.head()
    workspace.open(head)
    writeFileSync(path.join(workspace.path, ".gitignore"), "build/\n")
    mkdirSync(path.join(workspace.path, "build"))
    writeFileSync(path.join(workspace.path, "build", "out.bin"), "x")
    workspace.reset(head, [])
    expect(existsSync(path.join(workspace.path, "build"))).toBe(false)
    expect(existsSync(path.join(workspace.path, ".gitignore"))).toBe(false)
    workspace.close()
  })

  test("a file changed after the gates judged the checkout is not committed", () => {
    const repo = repository()
    const workspace = make(repo.root, repo.main, { isolation: { work_dir: folder() } }, "T-3")
    const head = repo.main.head()
    workspace.open(head)
    writeFileSync(path.join(workspace.path, "a.txt"), "judged\n")
    const judged = tree(workspace.path)
    writeFileSync(path.join(workspace.path, "late.txt"), "never judged\n")
    expect(() => commit(workspace, "task", judged, [])).toThrow(GitError)
    // The attempt does not count: its commit, and the work in it, is gone.
    expect(workspace.git.head()).toBe(head)
    expect(repo.main.head()).toBe(head)
    expect(existsSync(path.join(workspace.path, "a.txt"))).toBe(false)
    // The harness's own evidence files may follow the gates.
    writeFileSync(path.join(workspace.path, "a.txt"), "judged\n")
    const again = tree(workspace.path)
    writeFileSync(path.join(workspace.path, "late.txt"), "evidence\n")
    expect(commit(workspace, "task", again, ["late.txt"])).not.toBe(head)
    workspace.close()
  })

  test("the default work folder is outside the project, in the user's cache folder", () => {
    const repo = repository()
    const cache = folder()
    const saved = process.env.XDG_CACHE_HOME
    process.env.XDG_CACHE_HOME = cache
    try {
      expect(workDir(repo.root, {})).toMatch(new RegExp(`^${cache}/sdd-harness/work/${path.basename(repo.root)}-[0-9a-f]{10}$`))
    } finally {
      if (saved === undefined) delete process.env.XDG_CACHE_HOME
      else process.env.XDG_CACHE_HOME = saved
    }
  })
})

describe("execution environment", () => {
  test("only allowed variables reach a command", () => {
    const env = new ExecEnv({ sandbox: { env_allow: ["PATH", "LC_*"], env_set: { CI: "1" } } }, { PATH: "/bin", LC_ALL: "C", GITLAB_TOKEN: "t" })
    expect(env.env()).toEqual({ PATH: "/bin", LC_ALL: "C", CI: "1" })
  })

  test("a preset wraps gate commands, not the model, unless asked", () => {
    const work = folder()
    const env = new ExecEnv({ sandbox: { preset: "bwrap", network: false } })
    expect(env.wrap("make", work)).toStartWith("bwrap --ro-bind / / ")
    expect(env.wrap("make", work)).toContain("--unshare-net")
    expect(env.wrap("make", work, "model")).toBe("make")
    expect(env.describe()).toBe("preset bwrap for gates, no network")
  })

  test("a timeout kills the whole process group", async () => {
    const work = folder()
    const result = await ExecEnv.passthrough().run("(sleep 1; touch late.txt) & sleep 5", work, 0.3)
    expect(result.returncode).toBe(TIMEOUT_CODE)
    await Bun.sleep(1200)
    expect(existsSync(path.join(work, "late.txt"))).toBe(false)
  })

  // A real sandbox run: the seatbelt preset on macOS.
  test.skipIf(process.platform !== "darwin" || !Bun.which("sandbox-exec"))("seatbelt lets a gate write in its folder only", async () => {
    const work = folder()
    // Outside the temporary folders, which the preset leaves writable.
    const outside = mkdtempSync(path.join(import.meta.dir, ".outside-"))
    made.push(outside)
    const env = new ExecEnv({ sandbox: { preset: "seatbelt" } })
    expect((await env.run("echo in > made.txt", work, 10)).returncode).toBe(0)
    expect(readFileSync(path.join(work, "made.txt"), "utf8")).toBe("in\n")
    expect((await env.run(`echo out > '${outside}/escaped.txt'`, work, 10)).returncode).not.toBe(0)
    expect(existsSync(path.join(outside, "escaped.txt"))).toBe(false)
  })
})
