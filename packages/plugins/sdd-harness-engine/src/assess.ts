// Assessment of an existing project against the harness's compliance rules, and the roadmap that follows from it.
// Ported from gen-harness assess.py.
//
// Everything here is deterministic: the same checks that judge a task's changes (structure, stack, secrets, pinned
// versions, placeholders, file size, pipeline, ...) run over every tracked file of the project. Each rule that is not
// met becomes a finding; the findings are ordered into roadmap phases, safest and most basic first. The result is one
// document in a fixed format (`00_adoption/output/ASSESSMENT.md`) and one technical submission per phase, so the
// planning stages turn the roadmap into requirements, specifications and a backlog like any other work.

import { closeSync, openSync, readSync, statSync } from "node:fs"
import path from "node:path"
import { newTask, type Task } from "./backlog.js"
import { nostub, size } from "./checks.js"
import { problems as documentProblems } from "./documents.js"
import { type GateFn, loadPlugins } from "./gates.js"
import { matches } from "./glob.js"
import { enforced as layoutEnforced, managed, problems as layoutProblems, trackedFiles } from "./layout.js"
import { pyRegex } from "./pyregex.js"
import { now } from "./state.js"
import { requirementIds } from "./trace.js"
import { engineId } from "./version.js"
import { isMapping } from "./yaml.js"

export const ASSESSMENT = "00_adoption/output/ASSESSMENT.md"
export const PHASES = [
  "Make it safe",
  "One coherent stack",
  "Give every file its place",
  "Tests and architecture rules",
  "Code hygiene",
  "Delivery",
  "Describe the application",
]
/** gate -> [finding id, title, severity, phase index, what compliance means] */
const PLUGIN_RULES: Record<string, [string, string, string, number, string]> = {
  secrets: ["secrets", "Secrets in the repository", "high", 0, "Remove every credential from the files and the history that will be kept; load them from the environment."],
  stack: ["stack", "The stack is not one set of versions", "high", 1, "One platform BOM whose version is a single property; no version on managed dependencies; no forbidden frameworks."],
  pinned: ["pinned", "Dependencies that are not pinned", "medium", 1, "Give every dependency and plugin an exact version."],
  migrations: ["migrations", "Database migrations break the naming or ordering rules", "medium", 5, "Rename to the convention; never edit an applied migration, add a new one."],
  bpmn: ["bpmn", "Process definitions are not sound", "medium", 5, "Make every process executable, connected and bound to injected delegates."],
  realm: ["realm", "The identity realm file is unsafe", "high", 0, "No secrets or shipped users; exact redirects; TLS and brute-force protection on."],
  cipipeline: ["pipeline", "The CI/CD pipeline is missing or unsound", "medium", 5, "A pipeline with pinned images, no secrets, failing test and security jobs, named environments."],
  uistack: ["ui-stack", "The web UI's packages are not one coherent set", "medium", 1, "One version of each framework package, no second framework, package.json and the lock file in agreement."],
  slices: ["slice-imports", "Slices import each other", "medium", 2, "Move what two slices share into the shared package."],
}
/** Gates that need a task or a report; not meaningful for a whole project. */
const SKIP = new Set(["traceability", "coverage", "licence"])
const TEXT_LIMIT = 600_000
const SEVERITY: Record<string, number> = { high: 0, medium: 1, low: 2 }
const OWN = [".harness/", "00_adoption/", "01_requirements/", "02_specs/", "03_backlog/", "04_build/", "05_verify/", "_reference/"]

export interface Finding {
  readonly id: string
  readonly title: string
  readonly severity: string
  readonly phase: number
  readonly comply: string
  readonly count: number
  readonly examples: string[]
}

function finding(id: string, title: string, severity: string, phase: number, comply: string, items: string[]): Finding {
  return { id, title, severity, phase, comply, count: items.length, examples: items.slice(0, 10) }
}

/** The files that are text: not too large, no NUL byte in their first 2 KB. */
function textFiles(root: string, files: string[]) {
  return files.filter((rel) => {
    const full = path.join(root, rel)
    // A file that cannot be read is left out.
    try {
      if (statSync(full).size > TEXT_LIMIT) return false
      const fd = openSync(full, "r")
      const head = Buffer.alloc(2048)
      const read = readSync(fd, head, 0, 2048, 0)
      closeSync(fd)
      return !head.subarray(0, read).includes(0)
    } catch {
      return false
    }
  })
}

function lines(text: string) {
  return text.split(/\r\n|\r|\n/).filter((line) => line.trim())
}

/**
 * The stack rules on every build manifest of the project, wherever it lies today (an existing project rarely has it
 * where the profile will want it).
 */
async function stackLines(root: string, cfg: Record<string, unknown>, gate: GateFn, task: Task, files: string[]) {
  const wanted = String(section(section(cfg, "catalog"), "stack").manifest ?? "")
  const out: string[] = []
  for (const rel of files.filter((file) => wanted && path.basename(file) === path.basename(wanted))) {
    const here = structuredClone(cfg)
    section(section(here, "catalog"), "stack").manifest = rel
    const result = await gate({ task, changed: [rel], lockedChanged: [], root, cfg: here })
    if (!result.ok) out.push(...lines(result.detail).map((line) => (line.startsWith(rel) ? line : `${rel}: ${line}`)))
  }
  return out
}

export async function findings(root: string, cfg: Record<string, unknown>) {
  const files = trackedFiles(root).filter((file) => !OWN.some((own) => file.startsWith(own)))
  const text = textFiles(root, files)
  const out: Finding[] = []
  const gatesCfg = section(cfg, "gates")

  // 1. The gates of the profile, over the whole project.
  const scanCfg = structuredClone(cfg)
  // No build has produced a dependency tree yet.
  delete section(section(scanCfg, "catalog"), "stack").tree
  const plugins = await loadPlugins(root, strings(gatesCfg.plugins))
  const task = newTask({ id: "ADOPT", title: "", phase: 0, kind: "implement", goal: "" })
  for (const name of strings(gatesCfg.plugin_gates)) {
    const gate = plugins[name]
    const rule = PLUGIN_RULES[name]
    if (SKIP.has(name) || !gate || !rule) continue
    if (name === "stack") {
      const found = await stackLines(root, scanCfg, gate, task, files)
      if (found.length > 0) out.push(finding(...rule, found))
      continue
    }
    const result = await gate({ task, changed: text, lockedChanged: [], root, cfg: scanCfg })
    const reported = lines(result.detail || result.summary)
    const items = name === "cipipeline" && reported.some((line) => line.includes("no pipeline file was changed")) ? ["the project has no .gitlab-ci.yml"] : reported
    if (!result.ok) out.push(finding(...rule, items))
  }

  // 2. The project structure.
  if (layoutEnforced(cfg)) {
    const outside = layoutProblems(
      root,
      cfg,
      files.filter((file) => managed(file, cfg)),
    )
    if (outside.length > 0)
      out.push(
        finding(
          "structure",
          "Files outside the project structure",
          "high",
          2,
          "Write a specification per feature (it defines the slice), then move every file to the role it has in that slice; delete what has no role.",
          outside,
        ),
      )
    const roots = strings(section(cfg, "layout").managed_roots)
    const stray = [...new Set(files.filter((file) => !managed(file, cfg) && file.includes("/")).map((file) => file.split("/")[0] ?? ""))]
      .filter((top) => !roots.includes(top))
      .sort()
    if (!roots.some((top) => exists(path.join(root, top))))
      out.push(
        finding(
          "layout-roots",
          "The project is not laid out under the profile's roots",
          "high",
          2,
          `The application lives under: ${roots.join(", ")}. Move the existing folders there.`,
          stray.length > 0 ? stray.map((top) => `top-level folder: ${top}/`) : ["(no source folders found)"],
        ),
      )
  }

  // 3. Tests and architecture rules.
  const testGlobs = strings(gatesCfg.test_globs)
  const extensions = Object.keys(section(gatesCfg, "max_lines")).map((extension) => `.${extension.replace(/^\.+/, "")}`)
  const sources = text.filter((file) => extensions.length > 0 && extensions.some((extension) => file.endsWith(extension)) && !matches(file, testGlobs))
  const tests = text.filter((file) => matches(file, testGlobs))
  if (sources.length > 0 && tests.length === 0)
    out.push(
      finding("tests", "No tests in the places the profile looks", "high", 3, `Add tests that match: ${testGlobs.slice(0, 4).join(", ")}`, [
        `${sources.length} source file(s), 0 test file(s)`,
      ]),
    )
  const locked = strings(section(cfg, "backlog_rules").always_locked)
  const missing = locked.filter((pattern) => !files.some((file) => matches(file, [pattern])))
  if (missing.length > 0)
    out.push(
      finding(
        "architecture-rules",
        "The architecture rules are not installed",
        "high",
        3,
        "Install the templates from _reference/stack/ (the architecture test and the boundary configuration); they are locked afterwards.",
        missing,
      ),
    )

  // 4. Hygiene: placeholders and oversized files.
  const checked = [...sources, ...tests]
  const [stubsOk, , stubs] = extensions.length > 0 ? nostub(root, checked, strings(gatesCfg.forbidden_patterns).map((pattern) => pyRegex(pattern)), extensions) : [true, "", ""]
  if (!stubsOk) out.push(finding("placeholders", "Placeholders, disabled tests or suppressed warnings", "low", 4, "Finish or remove each one.", stubs.split("\n")))
  const limits = Object.fromEntries(Object.entries(section(gatesCfg, "max_lines")).map(([key, value]) => [key, Number(value)]))
  const [sizeOk, , oversized] = size(root, checked, limits)
  if (!sizeOk) out.push(finding("size", "Files over the size limit", "low", 4, "Split each file along its responsibilities.", oversized.split("\n")))

  // 5. The documents the harness reads.
  if (requirementIds(root, cfg).length === 0)
    out.push(
      finding(
        "requirements",
        "No requirements or specifications describe the application",
        "medium",
        6,
        "Submit what the application does today as business requirements; the planning stages turn them into specifications, which also define the slices.",
        ["01_requirements/output/ is empty"],
      ),
    )
  const badDocs = documentProblems(root, cfg)
  if (badDocs.length > 0) out.push(finding("documents", "Documents outside their fixed format", "medium", 6, "Bring each document to its format.", badDocs))
  return out.sort((a, b) => a.phase - b.phase || (SEVERITY[a.severity] ?? 3) - (SEVERITY[b.severity] ?? 3) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** The assessment as a document in its fixed format. */
export function render(root: string, cfg: Record<string, unknown>, found: Finding[], commit = "") {
  const head =
    `---\ngenerated: ${now().slice(0, 10)}\nengine: ${engineId()}\nprofile: ${String(cfg.profile ?? "")}\n` +
    `commit: ${commit || "-"}\nfiles: ${trackedFiles(root).length}\nfindings: ${found.length}\n---\n# Adoption assessment\n\n`
  const summary =
    "## Summary\n\n| Rule | Severity | Findings | Phase |\n|---|---|---|---|\n" +
    found.map((item) => `| ${item.id} | ${item.severity} | ${item.count} | ${item.phase + 1} |\n`).join("") +
    (found.length === 0 ? "| (all rules met) | - | 0 | - |\n" : "")
  const body =
    "\n## Findings\n" +
    found
      .map((item) => {
        const examples = item.examples.map((example) => `- ${example}`).join("\n") || "- (none)"
        const more = item.count > item.examples.length ? `\n- ... and ${item.count - item.examples.length} more` : ""
        return `\n### ${item.id}: ${item.title}\n**Severity:** ${item.severity}\n**Count:** ${item.count}\n**Examples:**\n${examples}${more}\n**To comply:** ${item.comply}\n`
      })
      .join("") +
    (found.length === 0 ? "\nThe project meets every rule the profile checks.\n" : "")
  const roadmap =
    "\n## Roadmap\n" +
    PHASES.map((title, index) => {
      const mine = found.filter((item) => item.phase === index)
      return mine.length > 0
        ? `\n### Phase ${index + 1} - ${title}\n${mine.map((item) => `- ${item.id}: ${item.comply} (${item.count} finding(s))\n`).join("")}`
        : ""
    }).join("") +
    (found.length === 0 ? "\nNothing to transform.\n" : "")
  return head + summary + body + roadmap
}

/**
 * One technical submission per roadmap phase (file name -> text), in the submission format, so the planning stages turn
 * the roadmap into requirements, specifications and tasks.
 */
export function submissions(found: Finding[]) {
  const date = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  const out: Record<string, string> = {}
  PHASES.forEach((title, index) => {
    const mine = found.filter((item) => item.phase === index)
    if (mine.length === 0) return
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
    const body = [`Bring the existing project into compliance with the harness rules, phase ${index + 1} of the adoption roadmap (\`${ASSESSMENT}\`).`, ""]
    for (const item of mine)
      body.push(
        `${item.title} (${item.count} finding(s), severity ${item.severity}). To comply: ${item.comply}`,
        "Examples:",
        ...item.examples.slice(0, 5).map((example) => `- ${example}`),
        "",
      )
    body.push("Behaviour of the application must not change; every step keeps the existing tests green.")
    const meta = `---\nkind: technical\ntitle: 'Adoption phase ${index + 1}: ${title}'\nauthor: harness adopt\nsubmitted: '${now(date)}'\n---\n\n`
    out[`${stamp}-adoption-${index + 1}-${slug}.md`] = `${meta}# Adoption phase ${index + 1}: ${title}\n\n${body.join("\n")}\n`
  })
  return out
}

export function score(found: Finding[]) {
  const high = found.filter((item) => item.severity === "high").length
  return found.length > 0 ? `${found.length} rule(s) not met (${high} high)` : "every rule the profile checks is met"
}

function exists(file: string) {
  // A path that cannot be looked at does not exist for the assessment.
  try {
    statSync(file)
    return true
  } catch {
    return false
  }
}

/** The mapping under `key`, the same object (a change to it changes `value`), or an empty one when there is none. */
function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}

function strings(value: unknown) {
  return Array.isArray(value) ? value.map(String) : []
}
