import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { chmod, mkdtemp, rm } from "fs/promises"
import os from "os"
import path from "path"
import { installGitHooks } from "./adapters.js"
import { gitEnvironment, restoreGitEnvironment, trailerLine } from "./domain.js"

// Real git in temporary repositories: the hooks are shell scripts git runs, so nothing short of git shows they work.
const trailer = trailerLine("AI-Assisted", { providerID: "anthropic", id: "claude-sonnet-4" })
let root: string
let hooks: string

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "ai-oversight-git-"))
  hooks = await installGitHooks(path.join(root, "data"))
})
afterAll(() => rm(root, { recursive: true, force: true }))

// The environment of a command OpenCode's agent runs, without the developer's own git configuration.
function agentEnv(extra: Record<string, string> = {}) {
  const base = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Ana",
    GIT_AUTHOR_EMAIL: "ana@example.com",
    GIT_COMMITTER_NAME: "Ana",
    GIT_COMMITTER_EMAIL: "ana@example.com",
    ...extra,
  }
  return { ...base, ...gitEnvironment(base, hooks, trailer) }
}

function git(cwd: string, args: string[], env: Record<string, string>) {
  const run = Bun.spawnSync(["git", ...args], { cwd, env })
  return { ok: run.exitCode === 0, out: run.stdout.toString(), err: run.stderr.toString() }
}

let count = 0
async function repo(hooksDir?: string, scripts: Record<string, string> = {}) {
  const dir = path.join(root, `repo-${count++}`)
  const env = agentEnv()
  git(root, ["init", "-q", "-b", "main", dir], env)
  const own = path.join(dir, hooksDir ?? ".git/hooks")
  if (hooksDir) git(dir, ["config", "core.hooksPath", hooksDir], env)
  await Promise.all(
    Object.entries(scripts).map(([name, body]) =>
      Bun.write(path.join(own, name), `#!/bin/sh\n${body}\n`).then(() => chmod(path.join(own, name), 0o755)),
    ),
  )
  return dir
}

const message = (dir: string) => git(dir, ["log", "-1", "--format=%B"], agentEnv()).out.trim()

describe("commits OpenCode's agent makes", () => {
  test("carry the trailer, also with --no-verify, and amending keeps one", async () => {
    const dir = await repo()
    expect(git(dir, ["commit", "-q", "--allow-empty", "-m", "Add a thing"], agentEnv()).ok).toBe(true)
    expect(message(dir)).toBe(`Add a thing\n\n${trailer}`)
    git(dir, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "Skip checks"], agentEnv())
    expect(message(dir)).toBe(`Skip checks\n\n${trailer}`)
    git(dir, ["commit", "-q", "--amend", "--no-edit"], agentEnv())
    expect(message(dir)).toBe(`Skip checks\n\n${trailer}`)
  })

  test("a message written in an editor is marked once written", async () => {
    const dir = await repo()
    const env = agentEnv({ GIT_EDITOR: "printf 'From the editor\\n' >" })
    expect(git(dir, ["commit", "-q", "--allow-empty"], env).ok).toBe(true)
    expect(message(dir)).toBe(`From the editor\n\n${trailer}`)
  })

  test("the repository's own hooks still run and can still stop the commit", async () => {
    const dir = await repo(undefined, {
      "pre-commit": 'echo "lint failed" >&2; exit 1',
      "commit-msg": 'printf "\\nReviewed-by: Bo\\n" >> "$1"',
    })
    const refused = git(dir, ["commit", "-q", "--allow-empty", "-m", "Broken"], agentEnv())
    expect(refused.ok).toBe(false)
    expect(refused.err).toContain("lint failed")
    expect(git(dir, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "Forced"], agentEnv()).ok).toBe(true)
    expect(message(dir)).toBe(`Forced\n\n${trailer}`)
  })

  test("merges are marked; commits git replays from someone's earlier work are not", async () => {
    const dir = await repo()
    // A person's own commits, outside OpenCode, on a branch and on main.
    const person = { ...agentEnv(), GIT_CONFIG_COUNT: "0" }
    git(dir, ["commit", "-q", "--allow-empty", "-m", "Base"], person)
    git(dir, ["checkout", "-q", "-b", "feature"], person)
    await Bun.write(path.join(dir, "a.txt"), "a\n")
    git(dir, ["add", "a.txt"], person)
    git(dir, ["commit", "-q", "-m", "Person's work"], person)
    git(dir, ["checkout", "-q", "main"], person)
    await Bun.write(path.join(dir, "b.txt"), "b\n")
    git(dir, ["add", "b.txt"], person)
    git(dir, ["commit", "-q", "-m", "Main moved"], person)

    expect(git(dir, ["rebase", "-q", "main", "feature"], agentEnv()).ok).toBe(true)
    expect(message(dir)).toBe("Person's work")
    // Onto the first commit, so the copy can't come out identical to the original within the same second.
    expect(git(dir, ["checkout", "-q", "-b", "copy", "main~1"], agentEnv()).ok).toBe(true)
    expect(git(dir, ["cherry-pick", "feature"], agentEnv()).ok).toBe(true)
    expect(message(dir)).toBe("Person's work")
    expect(git(dir, ["checkout", "-q", "main"], agentEnv()).ok).toBe(true)
    expect(git(dir, ["merge", "-q", "--no-ff", "-m", "Merge feature", "feature"], agentEnv()).ok).toBe(true)
    expect(message(dir)).toBe(`Merge feature\n\n${trailer}`)
  })

  test("a repository's own hooks folder (core.hooksPath, as husky sets) is honoured", async () => {
    const dir = await repo(".husky", { "commit-msg": 'cp "$1" "$(git rev-parse --git-dir)/checked"' })
    git(dir, ["commit", "-q", "--allow-empty", "-m", "Checked"], agentEnv())
    expect(await Bun.file(path.join(dir, ".git", "checked")).text()).toContain("Checked")
    expect(message(dir)).toBe(`Checked\n\n${trailer}`)
  })

  test("configuration the command passes through the environment is kept", async () => {
    const dir = await repo(undefined, { "post-commit": 'git config --get my.flag > "$(git rev-parse --git-dir)/seen"' })
    const env = agentEnv({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "my.flag", GIT_CONFIG_VALUE_0: "kept" })
    git(dir, ["commit", "-q", "--allow-empty", "-m", "Configured"], env)
    expect(await Bun.file(path.join(dir, ".git", "seen")).text()).toBe("kept\n")
    expect(message(dir)).toBe(`Configured\n\n${trailer}`)
  })
})

describe("gitEnvironment", () => {
  test("adds the hooks folder after the command's own configuration", () => {
    expect(gitEnvironment({ GIT_CONFIG_COUNT: "2" }, "C:\\Users\\ana\\hooks", "AI-Assisted: opencode")).toEqual({
      GIT_CONFIG_COUNT: "3",
      GIT_CONFIG_KEY_2: "core.hooksPath",
      GIT_CONFIG_VALUE_2: "C:/Users/ana/hooks",
      OPENCODE_AI_OVERSIGHT_GIT_CONFIG_COUNT: "2",
      OPENCODE_AI_ASSISTED_TRAILER: "AI-Assisted: opencode",
    })
  })

  test("leaves malformed configuration alone", () => {
    expect(gitEnvironment({ GIT_CONFIG_COUNT: "two" }, "/hooks", "AI-Assisted: opencode")).toBeUndefined()
  })

  test("a process started from an agent's command gets its environment back", () => {
    const env: Record<string, string | undefined> = agentEnv({ GIT_CONFIG_COUNT: "1" })
    restoreGitEnvironment(env)
    expect(env.GIT_CONFIG_COUNT).toBe("1")
    expect(Object.keys(env).filter((name) => name.startsWith("OPENCODE_"))).toEqual([])
    const plain: Record<string, string | undefined> = agentEnv()
    restoreGitEnvironment(plain)
    expect(plain.GIT_CONFIG_COUNT).toBeUndefined()
  })

  test("adds nothing to a command that already runs our hooks, which would then run themselves", async () => {
    expect(gitEnvironment(agentEnv(), hooks, trailer)).toBeUndefined()
    const dir = await repo()
    expect(git(dir, ["commit", "-q", "--allow-empty", "-m", "Nested"], agentEnv()).ok).toBe(true)
    expect(message(dir)).toBe(`Nested\n\n${trailer}`)
  })
})

describe("trailerLine", () => {
  test("names the model when it is known", () => {
    expect(trailer).toBe("AI-Assisted: opencode anthropic/claude-sonnet-4")
    expect(trailerLine("Assisted-by", undefined)).toBe("Assisted-by: opencode")
  })
})
