// Stages 1 to 3 of the workspace (requirements, specifications, backlog) as harness runs. Ported from gen-harness
// stages.py.
//
// `sdd-harness stage <name>` hands the stage's contract to the model in an isolated checkout and accepts the result
// only through gates, exactly like a build task: `scope` (only the stage's output), `stage-format` (every document
// follows the fixed format of its kind), `stage-chain` (nothing upstream is left uncovered) and, for the backlog,
// `stage-backlog` (the backlog loads, passes every backlog rule and every contract renders within budget). The output
// is committed as a draft; a person reviews it and sets `Status: approved`.

import { existsSync, lstatSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { BacklogError, load, newTask, type Task, validate } from "./backlog.js"
import { ContextBuilder } from "./context.js"
import { adrStatus } from "./docformat.js"
import { adrDir, kindOf, loadAdrs, problems as documentProblems } from "./documents.js"
import { type GateContext, type GateFn, GateResult } from "./gates.js"
import { ALL, anchors, check as traceCheck, REQ_SPEC, statusOf } from "./trace.js"
import { isMapping } from "./yaml.js"

export const LADDER: Record<string, unknown>[] = [{ mode: "", reset: true }, { mode: "fix" }, { mode: "fix" }]
export const NAMES = ["requirements", "specs", "backlog"] as const
export type StageName = (typeof NAMES)[number]

/** The folder a document pattern writes into. */
function folderOf(pattern: string) {
  return path.posix.dirname(`${pattern.split("*")[0]?.replace(/\/+$/, "")}/x`)
}

function existing(root: string, pattern: string) {
  return [...new Bun.Glob(pattern).scanSync({ cwd: root, onlyFiles: true })].sort()
}

function written(context: GateContext) {
  return context.changed.filter((file) => file.endsWith(".md") && isFile(path.join(context.root, file)))
}

export function anchorsGate(context: GateContext): GateResult {
  const problems: string[] = []
  const docs = written(context)
  for (const rel of docs) {
    const text = readFileSync(path.join(context.root, rel), "utf8")
    if (!statusOf(text)) problems.push(`${rel}: no \`Status: draft\` line in the first lines`)
    const ids = anchors(text)
    if (ids.length === 0) problems.push(`${rel}: no section heading ends in {#id}`)
    problems.push(...[...new Set(ids.filter((id) => ids.indexOf(id) !== ids.lastIndexOf(id)))].sort().map((id) => `${rel}: id '${id}' is used twice`))
    for (const line of text.split(/\r\n|\r|\n/))
      if (/^## /.test(line) && !/\{#[A-Za-z0-9_.:-]+\}\s*$/.test(line)) problems.push(`${rel}: section without an id: ${line.trim().slice(0, 80)}`)
  }
  if (docs.length === 0) problems.push("no document was written")
  return new GateResult("stage-anchors", problems.length === 0, problems.length === 0 ? "sections and status ok" : "document structure incomplete", problems.slice(0, 40).join("\n"))
}

/**
 * A stage never approves: every document it wrote or changed must be a draft (a decision: `proposed`). Approval is a
 * person's act; a model that could write `approved` would approve its own work, and a changed document that kept its
 * approval would carry it over to text nobody read.
 */
function notDrafts(context: GateContext, docs: string[]) {
  const folder = `${adrDir(context.cfg).replace(/\/+$/, "")}/`
  return docs.flatMap((rel) => {
    const text = readFileSync(path.join(context.root, rel), "utf8")
    const head = text.split(/\r\n|\r|\n/).slice(0, 15).join("\n")
    if (rel.startsWith(folder))
      // Read the way the loader reads it, not by a pattern.
      return adrStatus(text) !== "proposed"
        ? [`${rel}: a decision you wrote or changed is \`proposed\` - a person accepts it (the front matter holds the one plain line \`status: proposed\`)`]
        : []
    return statusOf(head) === "approved" ? [`${rel}: \`Status: approved\`; a document you wrote or changed is \`Status: draft\` - a person approves it`] : []
  })
}

/** Every document a stage wrote follows the fixed format of its kind (docformat.ts), and nothing else was written. */
export function formatGate(context: GateContext): GateResult {
  const docs = written(context)
  const problems = [
    ...documentProblems(context.root, context.cfg, docs),
    ...docs.filter((file) => !kindOf(file, context.cfg)).map((file) => `${file}: not a document this stage may write (no fixed format applies to this location)`),
    ...notDrafts(context, docs),
    // A stage writes its documents and nothing else: any other file would be committed without anyone reading it.
    ...context.changed
      .filter((file) => !file.endsWith(".md") && lexists(path.join(context.root, file)))
      .map((file) => `${file}: not a document; a stage writes only the documents of its stage`),
    ...(docs.length === 0 ? ["no document was written"] : []),
  ]
  return new GateResult(
    "stage-format",
    problems.length === 0,
    problems.length === 0 ? `${docs.length} document(s) follow their format` : "documents do not follow their fixed format",
    problems.slice(0, 40).join("\n"),
  )
}

export function chainGate(parts: string[]): GateFn {
  return async (context) => {
    const loaded = parts.some((part) => part !== REQ_SPEC) ? await loadOrError(context) : {}
    if (loaded instanceof Error) return new GateResult("stage-chain", false, "the backlog does not load", loaded.message)
    const problems = traceCheck(context.root, loaded, context.cfg, parts)
    return new GateResult("stage-chain", problems.length === 0, problems.length === 0 ? "chain complete" : "gaps between the stages", problems.slice(0, 40).join("\n"))
  }
}

export async function backlogGate(context: GateContext): Promise<GateResult> {
  const loaded = await loadOrError(context)
  if (loaded instanceof Error) return new GateResult("stage-backlog", false, "the backlog does not load", loaded.message)
  const problems = await validate(context.root, loaded, context.cfg)
  if (Object.keys(loaded).length === 0) problems.push("the backlog has no tasks")
  const all =
    problems.length > 0
      ? problems
      : new ContextBuilder(context.root, context.cfg).checkAll(Object.values(loaded), section(context.cfg, "ladder") as Record<string, { mode: string }[]>)
  return new GateResult(
    "stage-backlog",
    all.length === 0,
    all.length === 0 ? `${Object.keys(loaded).length} task(s) valid` : "the backlog breaks the backlog rules",
    all.slice(0, 40).join("\n"),
  )
}

/** The task, ladder, gates and extra contract values of a stage. */
export function define(name: string, root: string, cfg: Record<string, unknown>) {
  if (!(NAMES as readonly string[]).includes(name)) throw new Error(`unknown stage '${name}' (known: ${NAMES.join(", ")})`)
  const trace = section(cfg, "trace")
  const requirements = String(trace.requirements)
  const specs = String(trace.specs)
  const rules = section(cfg, "backlog_rules")
  const adrs = loadAdrs(root, cfg).map((adr) => adr.file)
  const common = { phase: 0, kind: "doc", splittable: false, min_tests: 0, max_turns: Number(section(rules, "defaults").max_turns ?? 40) }
  const stage = ((): [Task, Record<string, GateFn>] => {
    if (name === "requirements") {
      const folder = folderOf(requirements)
      return [
        newTask({
          id: "STAGE-1",
          title: "Write the requirements",
          goal: "Turn what the business and technical owners submitted into numbered, testable requirements.",
          paths: [`${folder}/**`],
          read_first: existing(root, path.posix.join(path.posix.dirname(folder), "input", "**")),
          gates: ["scope", "stage-format"],
          acceptance: [
            "Both files follow the fixed format shown below",
            "Business requirements are in requirements.md with ids starting `req-`",
            "Technical requirements are in technical.md with ids starting `tec-`",
            "Every requirement is testable; nothing is invented",
            "The first line of each file is `Status: draft`",
          ],
          ...common,
        }),
        { "stage-format": formatGate },
      ]
    }
    if (name === "specs")
      return [
        newTask({
          id: "STAGE-2",
          title: "Write the specifications",
          goal: "Turn each requirement into testable behaviour.",
          paths: [`${folderOf(specs)}/**`],
          read_first: existing(root, requirements),
          gates: ["scope", "stage-format", "stage-chain"],
          acceptance: [
            "Every specification and decision record follows its fixed format",
            "Every requirement id is named in the **Covers:** of a specification section",
            "Each specification starts with `Status: draft`; each decision is `proposed`",
          ],
          ...common,
        }),
        { "stage-format": formatGate, "stage-chain": chainGate([REQ_SPEC]) },
      ]
    return [
      newTask({
        id: "STAGE-3",
        title: "Write the backlog",
        goal: "Plan the build as a DAG of small tasks.",
        paths: [String(cfg.backlog)],
        read_first: [...existing(root, specs), ...adrs, ...existing(root, requirements)],
        gates: ["scope", "stage-backlog", "stage-chain"],
        acceptance: [
          "Every specification section is cited by a task (`spec: [file#anchor]`)",
          "Every requirement id appears in the `reqs:` of a task",
          "Each task touches one concern and a few files, and has acceptance criteria",
          "`harness validate` would pass",
        ],
        ...common,
      }),
      { "stage-backlog": backlogGate, "stage-chain": chainGate(ALL) },
    ]
  })()
  const ladder = LADDER.map((step) => ({ ...step }))
  if (ladder[0]) ladder[0].mode = `stage-${name}`
  const slices = section(rules, "slices")
  const kindDefaults = section(rules, "kind_defaults")
  const extras = {
    id_pattern: String(rules.id_pattern),
    kinds: strings(rules.kinds).join(", "),
    kind_gates:
      Object.keys(kindDefaults)
        .sort()
        .filter((kind) => isMapping(kindDefaults[kind]))
        .map((kind) => `- ${kind}: ${pyList((kindDefaults[kind] as Record<string, unknown>).gates)}`)
        .join("\n") || "- (the profile defines none)",
    slice_rules: slices.enabled
      ? `Tasks of kind ${strings(slices.kinds).join(", ")} name a \`slice\`; their paths lie inside:\n` +
        strings(slices.roots)
          .map((root) => `- ${root}`)
          .join("\n") +
        "\nShared paths any task may list:\n" +
        (strings(slices.shared_paths)
          .map((shared) => `- ${shared}`)
          .join("\n") || "- (none)")
      : "(this project does not use slices)",
    spec_rule: trace.require_approved
      ? `Every task except kind ${(Array.isArray(rules.unspecified_kinds) ? strings(rules.unspecified_kinds) : ["verify"]).join(", ")} cites a specification (\`spec:\`).`
      : "",
    extra_fields: strings(rules.extra_fields).join(", ") || "(none)",
    adr_dir: adrDir(cfg) || "(not used)",
    today: today(),
  }
  return { task: stage[0], ladder, gates: stage[1], extras }
}

async function loadOrError(context: GateContext): Promise<Record<string, Task> | Error> {
  // A backlog that does not load is the gate's finding, not a crash.
  try {
    return await load(context.root, context.cfg)
  } catch (error) {
    return error instanceof Error ? error : new BacklogError(String(error))
  }
}

/** Python's repr of a list of names (`['scope', 'tests']`), as gen-harness writes the kinds' gates into the contract. */
function pyList(value: unknown) {
  if (!Array.isArray(value)) return value === undefined || value === null ? "None" : String(value)
  return `[${value.map((item) => `'${String(item)}'`).join(", ")}]`
}

function today() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}

function strings(value: unknown) {
  return Array.isArray(value) ? value.map(String) : []
}

function isFile(file: string) {
  return existsSync(file) && statSync(file).isFile()
}

function lexists(file: string) {
  // lstat sees a link that points nowhere, which existsSync does not.
  try {
    lstatSync(file)
    return true
  } catch {
    return false
  }
}
