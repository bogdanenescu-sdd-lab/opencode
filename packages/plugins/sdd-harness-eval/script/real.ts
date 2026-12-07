// EV-2: real-model evaluation (EV-E in sdd-harness/BACKLOG.md). Builds D1 several times with the model EVAL_MODEL
// names, through the OpenAI-compatible server EVAL_BASE_URL with the key EVAL_API_KEY, then runs D1's hidden tests
// against each result and writes a report, compared with the accepted baseline when there is one.
//
//   bun script/real.ts <output folder>              EVAL_RUNS builds (default 5), each at most EVAL_RUN_MINUTES (90)
//   bun script/real.ts --accept <report.json>       make that report's summary the baseline (real/baseline/d1.json)
//
// The endpoint and key are credentials for internal testing: they live only in the environment, the OpenCode
// configuration names them as {env:...}, and nothing written here may contain them. The report doesn't name the model
// either, so a committed baseline stays model-neutral (HX-18). `opencode` must be on PATH, Python 3 and git too.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const HERE = path.join(import.meta.dir, "..")
const ENGINE_CLI = path.join(HERE, "..", "sdd-harness-engine", "src", "cli.ts")
const D1 = path.join(HERE, "scenarios", "d1-build", "project")
const HIDDEN = path.join(HERE, "real", "d1", "hidden")
const BASELINE = path.join(HERE, "real", "baseline", "d1.json")

if (process.argv[2] === "--accept") {
  const report = JSON.parse(readFileSync(required(process.argv[3], "the report to accept"), "utf8"))
  mkdirSync(path.dirname(BASELINE), { recursive: true })
  writeFileSync(
    BASELINE,
    `${JSON.stringify({ suite: "d1", runs: report.runs.length, summary: report.summary }, null, 2)}\n`,
  )
  console.log(`baseline: ${path.relative(process.cwd(), BASELINE)}`)
  process.exit(0)
}

const out = path.resolve(required(process.argv[2], "the output folder"))
const secrets = {
  key: required(process.env.EVAL_API_KEY, "EVAL_API_KEY"),
  url: required(process.env.EVAL_BASE_URL, "EVAL_BASE_URL"),
  model: required(process.env.EVAL_MODEL, "EVAL_MODEL"),
}
const count = Number(process.env.EVAL_RUNS || 5)
const minutes = Number(process.env.EVAL_RUN_MINUTES || 90)
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const runs = Array.from({ length: count }, (_, index) => index + 1).map((number) => {
  console.log(`run ${number} of ${count}`)
  const run = buildOnce(number)
  console.log(
    `  ${run.done}/${run.tasks} task(s) done, hidden tests ${run.hidden.passed}/${run.hidden.total}, ${run.minutes} min`,
  )
  return run
})
const summary = summarise(runs)
const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : undefined
const report = { suite: "d1", runs, summary, baseline: baseline?.summary ?? null }
writeFileSync(path.join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
writeFileSync(path.join(out, "report.md"), markdown(report))
const leaked = leaks(out)
if (leaked.length > 0) {
  // Nothing is kept: the job's artifacts must never carry the endpoint or the key.
  rmSync(out, { recursive: true, force: true })
  console.error(`the output named the evaluation endpoint or key in ${leaked.length} file(s); it was deleted`)
  process.exit(1)
}
console.log(readFileSync(path.join(out, "report.md"), "utf8"))

/** One build of D1 in fresh folders, and what came of it. */
function buildOnce(number: number) {
  const root = mkdtempSync(path.join(tmpdir(), "sdd-real-"))
  const home = path.join(root, "home")
  const project = path.join(root, "project")
  mkdirSync(path.join(home, ".config", "opencode"), { recursive: true })
  mkdirSync(project)
  writeFileSync(path.join(home, ".config", "opencode", "opencode.json"), openCodeConfig(secrets.model))
  const env = environment(home)
  git(project, env, "init", "-q", "-b", "main")
  harness(project, env, [
    "init",
    "--profile",
    "python-unittest",
    "--name",
    "Calculator",
    "--model",
    `eval/${secrets.model}`,
  ])
  cpSync(path.join(D1, "03_backlog", "backlog.yaml"), path.join(project, "03_backlog", "backlog.yaml"))
  cpSync(path.join(D1, "tests"), path.join(project, "tests"), { recursive: true })
  // D1 has no specifications to approve, and the key reaches OpenCode only through env_pass.
  const config = path.join(project, ".harness", "project.yaml")
  writeFileSync(
    config,
    `${readFileSync(config, "utf8").replace("require_approved: true", "require_approved: false")}\nadapters:\n  opencode:\n    env_pass: [EVAL_API_KEY, EVAL_BASE_URL]\n`,
  )
  git(project, env, "add", "-A")
  git(project, env, "-c", "user.name=eval", "-c", "user.email=eval@localhost", "commit", "-q", "-m", "baseline")
  harness(project, env, ["rules", "approve", "--by", "eval"])
  const started = Date.now()
  const run = harness(project, env, ["run"], minutes * 60_000)
  const result = {
    run: number,
    minutes: Math.round((Date.now() - started) / 600) / 100,
    exit: run.exitCode,
    ...outcome(project),
    hidden: hidden(project, root),
  }
  keep(project, path.join(out, `run-${number}`), run)
  rmSync(root, { recursive: true, force: true })
  return result
}

/** Only the evaluation provider may be used: no fallback to a cloud model, no web search. */
function openCodeConfig(model: string) {
  return `${JSON.stringify(
    {
      providers: {
        eval: {
          package: "@ai-sdk/openai-compatible",
          settings: { baseURL: "{env:EVAL_BASE_URL}", apiKey: "{env:EVAL_API_KEY}" },
          models: { [model]: { name: "Evaluation model" } },
        },
      },
      model: `eval/${model}`,
      policies: [
        { action: "provider.use", resource: "*", effect: "deny" },
        { action: "provider.use", resource: "eval", effect: "allow" },
        { action: "websearch.use", resource: "*", effect: "deny" },
      ],
    },
    null,
    2,
  )}\n`
}

function environment(home: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    LANG: "C.UTF-8",
    TZ: "UTC",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    EVAL_API_KEY: secrets.key,
    EVAL_BASE_URL: secrets.url,
  }
}

/** Tasks, attempts, ladder steps, block reasons and token use, from the run's state and ledger. */
function outcome(project: string) {
  const stateDir = path.join(project, ".harness", "state")
  const state = JSON.parse(readFileSync(path.join(stateDir, "state.json"), "utf8")) as {
    tasks?: Record<string, Record<string, unknown>>
  }
  const tasks = Object.entries(state.tasks ?? {}).filter(([id]) => !id.startsWith("STAGE-"))
  const ledger = readFileSync(path.join(stateDir, "ledger.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
  const attempts = ledger.filter((entry) => entry.event === "attempt")
  const usage = attempts.map((entry) => (entry.usage ?? {}) as Record<string, number>)
  const status = (wanted: string) => tasks.filter(([, task]) => task.status === wanted).length
  return {
    tasks: tasks.length,
    done: status("DONE"),
    blocked: status("BLOCKED"),
    split: status("SPLIT"),
    attempts: attempts.length,
    steps: tally(attempts.map((entry) => String(entry.mode ?? "?"))),
    failed_gates: tally(
      attempts.flatMap((entry) =>
        Object.entries((entry.gates ?? {}) as Record<string, boolean>)
          .filter(([, passed]) => !passed)
          .map(([gate]) => gate),
      ),
    ),
    reasons: tasks
      .filter(([, task]) => task.status === "BLOCKED")
      .map(
        ([id, task]) =>
          `${id}: ${String(task.reason ?? "")
            .split("\n")[0]
            ?.slice(0, 200)}`,
      ),
    tokens: usage.reduce((sum, item) => sum + (item.input_tokens ?? 0) + (item.output_tokens ?? 0), 0),
    cost_usd: usage.reduce((sum, item) => sum + (item.cost_usd ?? 0), 0),
  }
}

/** Runs the hidden tests from outside the project against its final code. */
function hidden(project: string, root: string) {
  const folder = path.join(root, "hidden")
  cpSync(HIDDEN, folder, { recursive: true })
  const done = Bun.spawnSync(["python3", "-m", "unittest", "discover", "-s", ".", "-p", "test_hidden.py"], {
    cwd: folder,
    env: { PATH: process.env.PATH ?? "", PYTHONPATH: project, PYTHONDONTWRITEBYTECODE: "1", LANG: "C.UTF-8" },
    timeout: 120_000,
  })
  const text = done.stderr.toString()
  const total = Number(/Ran (\d+) test/.exec(text)?.[1] ?? 0)
  const failed = [/failures=(\d+)/, /errors=(\d+)/].reduce(
    (sum, pattern) => sum + Number(pattern.exec(text)?.[1] ?? 0),
    0,
  )
  return { total, passed: total - failed }
}

/** What a person reviews afterwards: the harness output, the state and ledger, the run folders and the final code. */
function keep(project: string, target: string, run: ReturnType<typeof harness>) {
  mkdirSync(target, { recursive: true })
  writeFileSync(path.join(target, "harness.log"), `${run.stdout}${run.stderr}`)
  cpSync(path.join(project, ".harness", "state"), path.join(target, "state"), { recursive: true })
  if (existsSync(path.join(project, "04_build", "runs")))
    cpSync(path.join(project, "04_build", "runs"), path.join(target, "runs"), { recursive: true })
  const files = Bun.spawnSync(["git", "ls-files"], { cwd: project }).stdout.toString().split("\n").filter(Boolean)
  for (const file of files) cpSync(path.join(project, file), path.join(target, "code", file), { recursive: true })
}

function summarise(results: ReturnType<typeof buildOnce>[]) {
  const spread = (values: number[]) => ({
    mean: Math.round((values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1)) * 1000) / 1000,
    min: Math.min(...values),
    max: Math.max(...values),
  })
  return {
    tasks_done: spread(results.map((run) => (run.tasks ? run.done / run.tasks : 0))),
    hidden_passed: spread(results.map((run) => (run.hidden.total ? run.hidden.passed / run.hidden.total : 0))),
    blocked: spread(results.map((run) => run.blocked)),
    attempts_per_task: spread(results.map((run) => (run.tasks ? run.attempts / run.tasks : 0))),
    tokens: spread(results.map((run) => run.tokens)),
    cost_usd: spread(results.map((run) => run.cost_usd)),
    minutes: spread(results.map((run) => run.minutes)),
    steps: tally(
      results.flatMap((run) => Object.entries(run.steps).flatMap(([step, times]) => Array<string>(times).fill(step))),
    ),
    reasons: tally(results.flatMap((run) => run.reasons.map((reason) => reason.replace(/^[^:]+: /, "")))),
  }
}

function markdown(report: {
  runs: ReturnType<typeof buildOnce>[]
  summary: ReturnType<typeof summarise>
  baseline: ReturnType<typeof summarise> | null
}) {
  const metrics = [
    "tasks_done",
    "hidden_passed",
    "blocked",
    "attempts_per_task",
    "tokens",
    "cost_usd",
    "minutes",
  ] as const
  const row = (name: (typeof metrics)[number]) => {
    const now = report.summary[name]
    const before = report.baseline?.[name]
    const change = before
      ? `${now.mean - before.mean >= 0 ? "+" : ""}${Math.round((now.mean - before.mean) * 1000) / 1000}`
      : "—"
    return `| ${name} | ${now.mean} | ${now.min} – ${now.max} | ${before ? before.mean : "—"} | ${change} |`
  }
  return [
    `# D1 real-model evaluation: ${report.runs.length} run(s)`,
    "",
    "| Measure | Mean | Range | Baseline mean | Change |",
    "|---|---|---|---|---|",
    ...metrics.map(row),
    "",
    `Ladder steps used: ${
      Object.entries(report.summary.steps)
        .map(([step, times]) => `${step} ${times}`)
        .join(", ") || "none"
    }`,
    "",
    "Why tasks were blocked:",
    ...(Object.keys(report.summary.reasons).length > 0
      ? Object.entries(report.summary.reasons).map(([reason, times]) => `- ${times}× ${reason}`)
      : ["- none"]),
    "",
    "| Run | Done | Blocked | Attempts | Hidden tests | Minutes |",
    "|---|---|---|---|---|---|",
    ...report.runs.map(
      (run) =>
        `| ${run.run} | ${run.done}/${run.tasks} | ${run.blocked} | ${run.attempts} | ${run.hidden.passed}/${run.hidden.total} | ${run.minutes} |`,
    ),
    "",
  ].join("\n")
}

/** Files under `folder` that contain the key or the endpoint's host name (error messages may quote it without the port). */
function leaks(folder: string): string[] {
  const host = new URL(secrets.url).hostname
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((file) => path.join(folder, file))
    .filter((file) => statSync(file).isFile())
    .filter((file) => {
      const text = readFileSync(file, "latin1")
      return text.includes(secrets.key) || text.includes(host)
    })
}

function harness(project: string, env: Record<string, string>, args: string[], timeout = 600_000) {
  const done = Bun.spawnSync(["bun", ENGINE_CLI, ...args], { cwd: project, env, timeout })
  return { exitCode: done.exitCode, stdout: done.stdout.toString(), stderr: done.stderr.toString() }
}

function git(project: string, env: Record<string, string>, ...args: string[]) {
  const done = Bun.spawnSync(["git", ...args], { cwd: project, env })
  if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`)
}

function tally(values: string[]) {
  return values.reduce<Record<string, number>>(
    (counts, value) => ({ ...counts, [value]: (counts[value] ?? 0) + 1 }),
    {},
  )
}

function required(value: string | undefined, name: string) {
  if (!value) throw new Error(`${name} is required`)
  return value
}
