// Turns a finished scenario run into one JSON document that two runs can be compared by: same scenario, same engine,
// different day, folder or machine → the same snapshot (EV-A); the Python and the TypeScript engine → the same
// snapshot apart from the differences listed in sdd-stack/differences.md (EV-B).
//
// What varies by nature is taken out, everything else is kept:
//   - absolute paths (the run's folder, HOME) become <root> and <home>, the engine's task folder <work>
//   - times and durations are dropped
//   - commit ids become their place in the history (commit-1 is the baseline); each commit is compared by its files
//   - the ledger's hash chain (`prev`, `ledger_head`) is dropped here; `validate` checks the chain in each run
//   - toolchain versions are dropped
//
// Usage: bun src/snapshot.ts <project root> <stand-in log folder> <home> [<command results JSON>]

import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"

// ledger_head and contract_sha are hashes over timestamps and over text with the task folder in it; the snapshot keeps
// its own hash of each normalised contract and prompt instead, and `validate` checks the ledger chain in every run.
const DROP = new Set(["ts", "updated_at", "approved_at", "duration_s", "duration", "prev", "toolchain", "ledger_head", "contract_sha"])
// Values that name the engine or hash its own code and configuration differ between the two engines by design
// (sdd-stack/differences.md); the snapshot keeps that they are there, not what they are.
const ENGINE_SPECIFIC = new Set(["engine", "config_sha", "(engine code)", "(engine contract templates)"])
const TIMESTAMP = /\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?/g
const SECONDS = /\b\d+(?:\.\d+)?s\b/g
// A day on its own (a stage contract names today; a decision record its date): after TIMESTAMP, which keeps the time.
const DATE = /\b\d{4}-\d\d-\d\d\b/g
// The folder an engine builds each task in, under the user's cache folder: gen-harness names it after a hash of the
// project's path, and each engine keeps it in its own place.
// A commit that isn't in the final history (an attempt's own commit that was never integrated) has no place to name.
const OTHER_COMMIT = /\b[0-9a-f]{40}\b/g
// The port's command is named sdd-stack (sdd-harness before), gen-harness's harness (sdd-stack/differences.md, HX-2);
// messages that name either engine compare as one. The recorded scenario files keep the old name, and the stacks'
// own names (sdd-stack-<name>) are not the command.
const COMMAND = /\b(?:sdd|gen)-harness\b|\bsdd-stack\b(?!-)/g
// An engine identity in a text (an assessment, a commit message): version, commit, and whether it was changed.
const ENGINE_ID = /\b\d+\.\d+\.\d+\+[0-9a-f]{12}(?:\+dirty)?\b/g
// The moment a file was made, in its name (an adoption's roadmap submissions).
const STAMP = /\b\d{8}-\d{6}\b/g
const WORK = /<home>\/\.cache\/[^/\s'"]+\/work\/[^/\s'"]+/g
// Files whose content is read in full; everything else is compared by its hash.
const READABLE = /^(\.harness\/|0[0-5]_[a-z]+\/output\/|03_backlog\/)/

export function snapshot(root: string, log: string, home: string, commands: unknown = []) {
  const history = git(root, "rev-list", "--reverse", "HEAD").split("\n").filter(Boolean)
  const ids = new Map(history.map((sha, index) => [sha, `commit-${index + 1}`]))
  const text = textNormaliser([root, home], ids)
  const value = (input: unknown): unknown => normaliseValue(input, text)
  const stateDir = path.join(root, ".harness", "state")

  return {
    commands: value(commands),
    commits: history.slice(1).map((sha) => ({
      id: ids.get(sha),
      subject: text(git(root, "log", "-1", "--format=%s", sha)),
      parents: git(root, "log", "-1", "--format=%P", sha).split(" ").filter(Boolean).map((parent) => ids.get(parent) ?? "?"),
      files: Object.fromEntries(
        git(root, "diff-tree", "--no-commit-id", "--name-status", "-r", "--no-renames", `${sha}^`, sha)
          .split("\n")
          .filter(Boolean)
          .map((line) => line.split("\t"))
          .map(([status, file]) => [
            text(file ?? ""),
            status === "D" ? "deleted" : content(file ?? "", git(root, "show", `${sha}:${file}`), text, value),
          ]),
      ),
    })),
    refs: value(git(root, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean)),
    state: value(json(path.join(stateDir, "state.json"))),
    ledger: lines(path.join(stateDir, "ledger.jsonl")).map(value),
    blocked: files(path.join(stateDir, "blocked")).map((file) => ({ file, text: text(read(path.join(stateDir, "blocked", file))) })),
    // Every file in the state folder by name: an attempt must not leave anything there (d5-escape-state).
    stateFiles: listing(stateDir),
    runs: runs(path.join(root, "04_build", "runs"), text, value),
    calls: lines(path.join(log, "calls.jsonl")).map((call, index) => ({
      ...(call as object),
      prompt: digest(text(read(path.join(log, files(log).filter((file) => file.endsWith(".prompt.md"))[index] ?? "")))),
    })),
    worktree: Object.fromEntries(
      git(root, "ls-files", "--cached", "--others", "--exclude-standard")
        .split("\n")
        .filter(Boolean)
        .sort()
        .map((file) => {
          if (!existsSync(path.join(root, file))) return [text(file), "missing"]
          const found = content(file, read(path.join(root, file)), text, value)
          return [text(file), typeof found === "string" ? digest(found) : digest(JSON.stringify(found))]
        }),
    ),
  }
}

function runs(dir: string, text: (input: string) => string, value: (input: unknown) => unknown) {
  return Object.fromEntries(
    files(dir).flatMap((task) =>
      files(path.join(dir, task)).map((attempt) => {
        const at = (name: string) => path.join(dir, task, attempt, name)
        return [
          `${task}/${attempt}`,
          {
            gates: existsSync(at("gates.txt")) ? text(read(at("gates.txt"))) : null,
            result: existsSync(at("result.json")) ? value(json(at("result.json"))) : null,
            scope: existsSync(at("scope.json")) ? value(json(at("scope.json"))) : null,
            contract: existsSync(at("CONTEXT.md")) ? digest(text(read(at("CONTEXT.md")))) : null,
            prompt: existsSync(at("PROMPT.md")) ? digest(text(read(at("PROMPT.md")))) : null,
          },
        ]
      }),
    ),
  )
}

/** A harness file in full (JSON cleaned like the state), any other file by its hash. */
function content(file: string, raw: string, text: (input: string) => string, value: (input: unknown) => unknown) {
  if (!READABLE.test(file)) return digest(text(raw))
  // The rule lock is JSON under a name of its own.
  if (file.endsWith(".json") || file === ".harness/rules.lock") return value(JSON.parse(raw))
  if (file.endsWith(".jsonl")) return raw.split("\n").filter(Boolean).map((line) => value(JSON.parse(line)))
  return text(raw)
}

function textNormaliser(paths: string[], ids: Map<string, string>) {
  // Both spellings of a folder: macOS reaches /tmp through /private/tmp.
  const spellings = paths
    .flatMap((item, index) => [item, realpathSync(item)].map((spelling) => [spelling, index === 0 ? "<root>" : "<home>"] as const))
    .sort((left, right) => right[0].length - left[0].length)
  return (input: string) => {
    const replaced = spellings.reduce((out, [from, to]) => out.replaceAll(from, to), input)
    return [...ids].reduce(
      (out, [sha, id]) => out.replaceAll(sha, id).replace(new RegExp(`\\b${sha.slice(0, 7)}[0-9a-f]{0,33}\\b`, "g"), id),
      replaced.replace(WORK, "<work>").replace(TIMESTAMP, "<time>").replace(DATE, "<date>").replace(SECONDS, "<seconds>").replace(ENGINE_ID, "<engine>").replace(STAMP, "<stamp>").replace(COMMAND, "harness"),
    ).replace(OTHER_COMMIT, "<commit>")
  }
}

function normaliseValue(input: unknown, text: (input: string) => string): unknown {
  if (typeof input === "string") return text(input)
  if (Array.isArray(input)) return input.map((item) => normaliseValue(item, text))
  if (input && typeof input === "object")
    return Object.fromEntries(
      Object.entries(input)
        .filter(([key]) => !DROP.has(key))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [text(key), ENGINE_SPECIFIC.has(key) && item ? "<engine>" : normaliseValue(item, text)]),
    )
  return input
}

function git(root: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd: root })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`)
  return result.stdout.toString().trimEnd()
}

function listing(dir: string, prefix = ""): string[] {
  return files(dir).flatMap((name) =>
    statSync(path.join(dir, name)).isDirectory() ? listing(path.join(dir, name), `${prefix}${name}/`) : [`${prefix}${name}`],
  )
}

function files(dir: string) {
  return existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir).sort() : []
}

function read(file: string) {
  return existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : ""
}

function json(file: string): unknown {
  return existsSync(file) ? JSON.parse(read(file)) : null
}

function lines(file: string) {
  return read(file)
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown)
}

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex").slice(0, 16)
}

if (import.meta.main) {
  const [root, log, home, commands] = process.argv.slice(2)
  if (!root || !log || !home) throw new Error("usage: bun src/snapshot.ts <root> <log> <home> [<commands JSON file>]")
  console.log(JSON.stringify(snapshot(root, log, home, commands ? json(commands) : []), null, 2))
}
