import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import type { Task } from "../src/backlog.js"
import * as checks from "../src/checks.js"
import { ExecEnv } from "../src/execenv.js"
import { condense, Gates } from "../src/gates.js"
import * as protect from "../src/protect.js"
import { text as redact } from "../src/redact.js"
import { make as makeReporter } from "../src/reporters.js"
import { pyRegex } from "../src/pyregex.js"

// Every gate run and every helper call gen-harness 1.14.2's own tests made, with its result
// (script/record-gate-samples.py). Configurations and project folders are kept once, in blobs.json.
const FIXTURES = path.join(import.meta.dir, "fixtures", "gates")
// A blob a secret scanner would flag is stored gzip + base64 (`encoded`), so the repository holds no realistic secret.
const BLOBS: Record<string, unknown> = Object.fromEntries(
  Object.entries(JSON.parse(readFileSync(path.join(FIXTURES, "blobs.json"), "utf8")) as Record<string, unknown>).map(([key, value]) => [
    key,
    value && typeof value === "object" && "encoded" in value
      ? JSON.parse(gunzipSync(Buffer.from(String((value as { encoded: string }).encoded), "base64")).toString())
      : value,
  ]),
)

interface Sample {
  fn: string
  test: string
  args?: unknown[]
  result: unknown
  files?: string
  [key: string]: unknown
}

const SAMPLES: Sample[] = readFileSync(path.join(FIXTURES, "samples.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .map((sample) => (sample.encoded ? JSON.parse(gunzipSync(Buffer.from(sample.encoded, "base64")).toString()) : sample))

const blob = <T,>(key: unknown) => BLOBS[String(key)] as T
const config = (value: unknown) => (value && typeof value === "object" && "cfg" in value ? blob<Record<string, unknown>>((value as { cfg: string }).cfg) : value) as Record<string, unknown>

/** Writes a sample's project folder into a fresh directory. */
function project(sample: Sample) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-gate-")))
  for (const [file, content] of Object.entries(blob<Record<string, string | null>>(sample.files ?? "") ?? {})) {
    // An entry ending in "/" is a folder that was empty, or held only its own .git.
    if (content === null) {
      mkdirSync(path.join(root, file), { recursive: true })
      continue
    }
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), content)
  }
  // A project that was a git repository (code under test may call git) is one again, with its files committed.
  if (sample.git) {
    const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root })
    git("init", "-q")
    git("add", "-A")
    git("commit", "-q", "-m", "baseline")
  }
  return root
}

/**
 * The replay's own folder becomes <root>, as the recorder wrote gen-harness's. Python's unittest output differs
 * between versions in ways no gate decides on: durations, 3.11's ^^^ markers under a traceback, and its
 * `(module.Class.test)` names (3.9: `(module.Class)`).
 */
function normal(value: unknown, root: string) {
  const text = JSON.stringify(value)
    .replaceAll(root, "<root>")
    .replace(/(?:\/private)?\/var\/folders\/[A-Za-z0-9_+-]+\/[A-Za-z0-9_+-]+\/T\/[^\s"'/:,)\]\\]*|(?:\/private)?\/tmp\/[^\s"'/:,)\]\\]+/g, "<tmp>")
    .replace(/in \d+\.\d+s/g, "in <seconds>s")
    .replace(/\\n\s*[~^]+(?=\\n)/g, "")
    .replace(/((?:FAIL|ERROR): (\w+) \([\w.]+?)\.\2\)/g, "$1)")
  return JSON.parse(text)
}

const HELPERS: Record<string, (sample: Sample, root: string) => unknown> = {
  "checks.readable": (s, root) => checks.readable(root, s.args?.[1] as string[]),
  "checks.scope": (s) => checks.scope(s.args?.[0] as string[], s.args?.[1] as string[]),
  "checks.locked": (s) => checks.locked(s.args?.[0] as string[]),
  "checks.nostub": (s, root) =>
    checks.nostub(root, s.args?.[1] as string[], (s.args?.[2] as string[]).map((pattern) => pyRegex(pattern)), s.args?.[3] as string[]),
  "checks.size": (s, root) => checks.size(root, s.args?.[1] as string[], s.args?.[2] as Record<string, number>),
  "checks.hastests": (s) => checks.hastests(s.args?.[0] as string[], s.args?.[1] as string[]),
  "checks.headings": (s, root) => checks.headings(root, s.args?.[1] as string[]),
  "redact.text": (s) => redact(s.args?.[0] as string, (s.args?.[1] as Record<string, string>) ?? {}),
  "gates.condense": (s) => condense(s.args?.[0] as string, (s.args?.[1] as number) ?? 120),
  "OutputRegex.counts": (s) => makeReporter({ type: "output-regex", patterns: s.args?.[0], combine: s.args?.[1] }).counts("", s.args?.[2] as string),
  "protect.reserved": (s) => protect.reserved(config(s.args?.[0])),
  "protect.touched": (s) => protect.touched(s.args?.[0] as string[], config(s.args?.[1])),
  "protect.task_problems": (s) => protect.taskProblems(s.args?.[0] as Task, config(s.args?.[1])),
  "protect.floor_problems": (s, root) => protect.floorProblems(s.args?.[0] as Task, config(s.args?.[1]), s.args?.[2] ? root : ""),
  "protect.setup_problems": (s) => protect.setupProblems(s.args?.[0] as Record<string, Task>, config(s.args?.[1])),
  "protect.kind_outside": (s) => protect.kindOutside(s.args?.[0] as Task, s.args?.[1] as string[], config(s.args?.[2])),
  "protect.earlier_tests": (s) => protect.earlierTests(s.args?.[0] as Task, config(s.args?.[1]), s.args?.[2] as string[], s.args?.[3] as string[]),
  "protect.installed_once": (s) => protect.installedOnce(s.args?.[0] as Task, config(s.args?.[1]), s.args?.[2] as string[], s.args?.[3] as string[]),
  "protect.text_problems": (s, root) => protect.textProblems(root, s.args?.[1] as Task, config(s.args?.[2])),
}

async function gateRun(sample: Sample, root: string) {
  const cfg = { ...blob<Record<string, unknown>>(sample.cfg) }
  // Bundled catalog gates arrive in HX-6; the runs recorded here are of other gates, which don't use them.
  cfg.plugins = ((cfg.plugins as string[] | undefined) ?? []).filter((plugin) => !plugin.startsWith("catalog:"))
  const exec = sample.exec as { allow: string[]; env_set: Record<string, string>; command: string }
  const gates = await Gates.create(root, JSON.parse(JSON.stringify(cfg).replaceAll("<root>", root)), {
    fullCfg: blob(sample.full_cfg),
    execenv: new ExecEnv({ sandbox: { env_allow: exec.allow, env_set: exec.env_set, command: exec.command } }),
    precheck: sample.precheck ? () => String(sample.precheck) : undefined,
  })
  gates.protectedChanged = sample.protected_changed as string[]
  const result = await gates.runOne(String(sample.gate), sample.task as Task, sample.changed as string[], sample.locked_changed as string[])
  return { name: result.name, ok: result.ok, summary: result.summary, detail: result.detail, kind: result.kind, flaky: result.flaky }
}

/**
 * Samples whose outcome depends on more than the files: the replay rebuilds a plain repository, not the worktree,
 * its main repository and the branches gen-harness's test had. Each is named with the reason.
 */
const NOT_REPLAYABLE: Record<string, string> = {
  "test_judged_tree.Reach.test_a_test_cannot_approve_rules_through_the_local_inbox tests":
    "the test under the gate commits to the project's inbox branch from inside a worktree (HX-7 covers it with a real worktree)",
}

describe("gate samples recorded from gen-harness 1.14.2", () => {
  test("every recorded function has a port", () => {
    expect([...new Set(SAMPLES.map((sample) => sample.fn))].filter((fn) => fn !== "Gates.run_one" && !(fn in HELPERS))).toEqual([])
  })

  const replayable = SAMPLES.filter((sample) => !(sample.worktree && `${sample.test} ${sample.gate}` in NOT_REPLAYABLE))

  test("only the named samples are left out of the replay", () => {
    // The named gate runs twice in its gen-harness test.
    expect(SAMPLES.length - replayable.length).toBe(2)
  })

  test.each(replayable.map((sample, index) => [`${index} ${sample.fn} ${sample.gate ?? ""} (${sample.test.split(".").slice(-2).join(".")})`, sample] as const))(
    "%s",
    async (_, sample) => {
      const root = project(sample)
      try {
        const actual = sample.fn === "Gates.run_one" ? await gateRun(sample, root) : HELPERS[sample.fn]?.(sample, root)
        expect(normal(actual ?? null, root)).toEqual(normal(sample.result, root))
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
    30000,
  )
})
