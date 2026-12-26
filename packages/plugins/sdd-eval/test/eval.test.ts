import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { tmpdir } from "node:os"
import path from "node:path"
import { snapshot } from "../src/snapshot.js"

const HERE = path.join(import.meta.dir, "..")
const STANDIN = path.join(HERE, "standin", "bin", "opencode")

describe("stand-in model", () => {
  test("plays the scripted attempts in order, repeats the last, and logs each call", () => {
    const work = folder("standin")
    const script = path.join(work, "script.yaml")
    writeFileSync(script, 'T-01:\n  - write: {a.txt: "one"}\n  - write: {a.txt: "two"}\n    tokens: {input: 7, output: 3}\n')
    const env = { ...process.env, OPENCODE_EVAL_SCRIPT: script, OPENCODE_EVAL_LOG: path.join(work, "log"), HARNESS_TASK: "T-01" }
    const prompt = path.join(work, "PROMPT.md")
    writeFileSync(prompt, "identity\n---\n# Fix task T-01 - Thing\n")
    const call = () => Bun.spawnSync([STANDIN, "run", "--format", "json", "-f", prompt, "go"], { cwd: work, env })
    const outputs = [call(), call(), call()].map((result) => result.stdout.toString().trim().split("\n").map((line) => JSON.parse(line)))
    expect(Bun.file(path.join(work, "a.txt")).text()).resolves.toBe("two")
    expect(outputs[0]?.map((event) => event.type)).toEqual(["step_start", "text", "step_finish"])
    expect(outputs[2]?.[2].part.tokens.input).toBe(7)
    const calls = readLines(path.join(work, "log", "calls.jsonl"))
    expect(calls.map((entry) => entry.attempt)).toEqual([1, 2, 3])
    expect(calls[0]?.heading).toBe("# Fix task T-01 - Thing")
  })

  test("a scripted provider failure prints the error and exits 1", () => {
    const work = folder("standin-fail")
    writeFileSync(path.join(work, "script.yaml"), "T-01:\n  - fail: limit\n")
    writeFileSync(path.join(work, "PROMPT.md"), "# Task T-01\n")
    const result = Bun.spawnSync([STANDIN, "run", "-f", path.join(work, "PROMPT.md"), "go"], {
      cwd: work,
      env: { ...process.env, OPENCODE_EVAL_SCRIPT: path.join(work, "script.yaml"), OPENCODE_EVAL_LOG: path.join(work, "log"), HARNESS_TASK: "T-01" },
    })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain("429 Too Many Requests")
  })
})

describe("snapshot", () => {
  test("two runs that differ only in folder, time and commit ids give the same snapshot", () => {
    const runs = [run("2026-01-01T10:00:00Z"), run("2026-06-30T23:59:59Z")]
    expect(runs[0]).toEqual(runs[1])
    expect(JSON.stringify(runs[0])).not.toContain(tmpdir())
  })

  test("commits are named by their place in the history and state keeps no times", () => {
    const shot = run("2026-01-01T10:00:00Z") as { commits: { id: string; subject: string }[]; state: Record<string, unknown> }
    expect(shot.commits.map((commit) => commit.id)).toEqual(["commit-2"])
    expect(shot.commits[0]?.subject).toBe("[T-01] done in commit-1")
    expect(shot.state).toEqual({ tasks: { "T-01": { checkpoint: "commit-1", status: "DONE" } } })
  })
})

describe("recorded baseline", () => {
  const scenarios = readdirSync(path.join(HERE, "scenarios")).filter((name) => existsSync(path.join(HERE, "scenarios", name, "project")))

  test.each(scenarios)("%s has a baseline recorded from gen-harness 1.14.2", async (name) => {
    const baseline = await Bun.file(path.join(HERE, "baseline", `${name}.json`)).json()
    expect(baseline.commands.at(-1).command).toEqual(["validate"])
  })

  test("every gate sample has a verdict, and encoded files decode", async () => {
    const samples: { id: string; files: { files: Record<string, string | { gzip_base64: string }> } }[] = await Bun.file(
      path.join(HERE, "scenarios", "d4-gates", "samples.json"),
    ).json()
    const verdicts = await Bun.file(path.join(HERE, "baseline", "d4-gates.json")).json()
    expect(samples.length).toBeGreaterThan(100)
    expect(Object.keys(verdicts).sort()).toEqual(samples.map((sample) => sample.id).sort())
    const encoded = samples.flatMap((sample) => Object.values(sample.files.files)).filter((file) => typeof file !== "string")
    expect(encoded.length).toBeGreaterThan(0)
    for (const file of encoded) expect(gunzipSync(Buffer.from(file.gzip_base64, "base64")).toString().length).toBeGreaterThan(0)
  })
})

function run(time: string) {
  const work = folder("snapshot")
  const root = path.join(work, "project")
  const home = path.join(work, "home")
  mkdirSync(path.join(root, ".harness", "state"), { recursive: true })
  mkdirSync(home)
  const env = { ...process.env, GIT_AUTHOR_DATE: time, GIT_COMMITTER_DATE: time, GIT_CONFIG_GLOBAL: "/dev/null" }
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, env })
  writeFileSync(path.join(root, "a.txt"), "a\n")
  git("init", "-q", "-b", "main")
  git("add", "a.txt")
  git("commit", "-q", "-m", "baseline")
  const first = git("rev-parse", "HEAD").stdout.toString().trim()
  writeFileSync(path.join(root, "b.txt"), `written at ${time} in ${root}\n`)
  git("add", "b.txt")
  git("commit", "-q", "-m", `[T-01] done in ${first.slice(0, 7)}`)
  writeFileSync(
    path.join(root, ".harness", "state", "state.json"),
    JSON.stringify({ tasks: { "T-01": { status: "DONE", checkpoint: first, updated_at: time } } }),
  )
  return snapshot(root, path.join(work, "log"), home)
}

function folder(name: string) {
  return mkdtempSync(path.join(tmpdir(), `sdd-eval-${name}-`))
}

function readLines(file: string) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}
