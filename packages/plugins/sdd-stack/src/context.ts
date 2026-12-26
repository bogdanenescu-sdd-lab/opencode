// The contract of one attempt. Ported from gen-harness context.py.
//
// Every model call gets a fresh, explicit, size-bounded contract (CONTEXT.md) assembled from files in the repository,
// plus an inputs/ folder with the same material as separate files, saved in the attempt's run folder outside the
// checkout. Templates come from the project's contracts_dir first and the engine's contracts/ second; {{name}}
// placeholders are filled from the task, the project settings (`project.*`, `project.vars`), the reference rules that
// match the task and the run (verify commands, failure, history, the note the previous attempt left). The identity
// template renders the always-on rules into the agent's standing instructions (AGENTS.md).
//
// The budget (`context.max_prompt_tokens`) covers identity plus contract. Optional parts are dropped in a fixed order
// when a contract is too large; if it still does not fit, the task is refused before any model call.

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Task } from "./backlog.js"
import { pyStr } from "./docformat.js"
import { decisionsFor } from "./documents.js"
import { baseDir } from "./glob.js"
import { forTask as layoutFor } from "./layout.js"
import { inside, isStage, testsProtected } from "./protect.js"
import { alwaysText, forTask as rulesFor } from "./rules.js"
import { extractSection, isFile, read, splitRef } from "./trace.js"
import { isMapping } from "./yaml.js"

const PLACEHOLDER = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g
export const ENGINE_CONTRACTS = path.join(import.meta.dir, "..", "contracts")
const SHRINK_ORDER = ["tree", "history", "handover", "read_first"]
const OMITTED = "(omitted to fit the context budget)"

// Optional {{vars}} every project can override through `project.vars`; they keep the engine prompts stack-neutral.
const DEFAULT_VARS: Record<string, string> = {
  role: "senior software engineer",
  test_selector_example: "<test selector in the notation of the stack>",
  test_first_rules:
    "- Production code: create only the types/functions the tests need, with bodies that return a trivial wrong value.\n" +
    "  Do NOT implement behaviour. Do NOT throw 'not implemented' errors.\n" +
    "- Tests must compile/load and must FAIL for behavioural reasons (assertions), not for syntax or import errors.",
}

export class ContextTooLarge extends Error {}
export class TemplateError extends Error {}

/** Python counts characters, not UTF-16 units; both engines estimate from the same number. */
export function estimateTokens(text: string) {
  return Math.trunc([...text].length / 3.4) + 1
}

export function render(template: string, parts: Record<string, string>) {
  const unknown = [...new Set([...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? ""))].filter((name) => !(name in parts)).sort()
  if (unknown.length > 0)
    throw new TemplateError(`template uses unknown placeholder(s): ${unknown.map((name) => `{{${name}}}`).join(", ")}`)
  return template.replace(PLACEHOLDER, (_, name: string) => parts[name] ?? "")
}

export function digest(text: string) {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16)
}

export class ContextBuilder {
  readonly maxTokens: number
  readonly treeLimit: number
  readonly ignored: Set<string>
  readonly projectDir: string

  /** `cfg` is the whole effective configuration. */
  constructor(
    readonly root: string,
    readonly cfg: Record<string, unknown>,
  ) {
    const context = section(cfg, "context")
    this.maxTokens = Number(context.max_prompt_tokens ?? 14000)
    this.treeLimit = Number(context.tree_max_entries ?? 80)
    this.ignored = new Set(Array.isArray(context.ignored_dirs) ? context.ignored_dirs.map(String) : [])
    this.projectDir = path.join(root, String(cfg.contracts_dir ?? ".harness/contracts"))
  }

  projectParts(kind = ""): Record<string, string> {
    const project = section(this.cfg, "project")
    const vars = section(project, "vars")
    const role = section(section(this.cfg, "roles"), kind)
    return {
      ...DEFAULT_VARS,
      ...Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, pyStr(value)])),
      // A specialised role works on tasks of this kind.
      ...(role.role ? { role: pyStr(role.role) } : {}),
      project_name: text(project.name),
      base_package: text(project.base_package),
      reference_slice: text(project.reference_slice) || "(none)",
      rules: alwaysText(this.root, this.cfg) || "(none)",
      handover_file: text(this.cfg.handover_file) || "(not used)",
    }
  }

  template(mode: string) {
    for (const base of [this.projectDir, ENGINE_CONTRACTS]) {
      const file = path.join(base, `${mode}.md`)
      if (isFile(file)) return read(file)
    }
    throw new TemplateError(`no contract template '${mode}.md' in ${this.projectDir} or ${ENGINE_CONTRACTS}`)
  }

  /** The standing instructions of an attempt (AGENTS.md); a task kind with a role (`roles.<kind>`) gets its identity. */
  identity(kind = "") {
    return render(this.template("identity"), this.projectParts(kind))
  }

  specText(refs: string[]) {
    return refs
      .map((ref) => {
        const [file = "", anchor = ""] = splitRef(ref)
        if (!inside(this.root, file)) throw new TemplateError(`specification reference '${ref}' leaves the project; nothing outside it is read`)
        const content = read(path.join(this.root, file))
        return `<!-- ${ref} -->\n${anchor ? extractSection(content, anchor) : content}`
      })
      .join("\n\n")
  }

  tree(patterns: string[]) {
    const bases = [...new Set(patterns.map(baseDir).filter(Boolean))].sort()
    const entries = [
      ...new Set(
        bases.flatMap((base) => {
          const full = path.join(this.root, base)
          if (!existsSync(full) || !statSync(full).isDirectory() || !inside(this.root, base)) return []
          return this.walk(base)
        }),
      ),
    ].sort()
    const shown = entries.length > this.treeLimit ? [...entries.slice(0, this.treeLimit), `... (${entries.length - this.treeLimit} more)`] : entries
    return shown.length > 0 ? shown.join("\n") : "(no files yet)"
  }

  parts(task: Task, extras: Record<string, string>) {
    const parts: Record<string, string> = {
      ...this.projectParts(),
      task_id: task.id,
      title: task.title,
      kind: task.kind,
      goal: task.goal.trim(),
      slice: task.slice || "-",
      reqs: task.reqs.join(", ") || "-",
      acceptance: task.acceptance.map((item, index) => `${index + 1}. ${item}`).join("\n") || "-",
      paths: task.paths.map((item) => `- ${item}`).join("\n"),
      locked: [...task.locked.map((item) => `- ${item}`), ...this.kept(task)].join("\n") || "- (none)",
      read_first: task.read_first.map((item) => `- ${item}`).join("\n") || "- (none)",
      spec: task.spec.length > 0 ? this.specText(task.spec) : "(no spec excerpt)",
      tree: this.tree(task.paths),
      task_rules: rulesFor(this.root, this.cfg, task) || "(none beyond the standing rules)",
      decisions: decisionsFor(this.root, this.cfg, task) || "(none)",
      layout: layoutFor(this.cfg, task) || "(this project defines no fixed structure; follow the allowed paths)",
      verify: "",
      failure: "",
      history: "",
      handover: "(none)",
    }
    for (const [key, value] of Object.entries(extras)) if (value || !(key in parts)) parts[key] = value
    return parts
  }

  /** Renders the contract; drops optional parts in a fixed order when identity + contract are over the budget. */
  build(mode: string, task: Task, extras: Record<string, string>) {
    const parts = this.parts(task, extras)
    const template = this.template(mode)
    const fixed = estimateTokens(this.identity(task.kind))
    let prompt = render(template, parts)
    for (const key of SHRINK_ORDER) {
      if (fixed + estimateTokens(prompt) <= this.maxTokens) break
      parts[key] = OMITTED
      prompt = render(template, parts)
    }
    const total = fixed + estimateTokens(prompt)
    if (total > this.maxTokens)
      throw new ContextTooLarge(
        `${task.id}: identity + contract ~${total} tokens > budget ${this.maxTokens}; split the task, its spec section or the standing rules`,
      )
    return prompt
  }

  /** Renders every contract a run could need and reports what would fail at run time. */
  checkAll(tasks: Task[], ladders: Record<string, { mode: string }[]>) {
    const identity = attempt(() => this.identity())
    if (identity) return [`identity: ${identity}`]
    return tasks
      .filter((task) => task.kind !== "verify")
      .flatMap((task) => {
        const steps = ladders[task.kind] ?? ladders.default ?? []
        return [...new Set(steps.map((step) => step.mode))].flatMap((mode) => {
          const problem = attempt(() => this.build(mode, task, {}))
          return problem ? [`${task.id} (${mode}): ${problem}`] : []
        })
      })
  }

  /** Saves CONTEXT.md and the inputs/ files of an attempt in `runDir`; returns the CONTEXT.md path. */
  writeContract(runDir: string, contract: string, task: Task, extras: Record<string, string>) {
    mkdirSync(path.join(runDir, "inputs", "spec"), { recursive: true })
    const file = path.join(runDir, "CONTEXT.md")
    writeFileSync(file, contract)
    task.spec.forEach((ref, index) => {
      const name = ref.replace(/[^A-Za-z0-9._-]+/g, "_")
      writeFileSync(path.join(runDir, "inputs", "spec", `${String(index + 1).padStart(2, "0")}-${name}.md`), this.specText([ref]))
    })
    for (const key of ["failure", "history", "verify", "handover"]) {
      const value = extras[key]
      if (value) writeFileSync(path.join(runDir, "inputs", `${key}.md`), value)
    }
    return file
  }

  private kept(task: Task) {
    if (isStage(task)) return []
    return [
      "- the harness workspace: the numbered stage folders and `.harness/`",
      ...(testsProtected(this.cfg) ? ["- every test file that already exists and that this task did not write: put new tests in a new test file"] : []),
    ]
  }

  private walk(dir: string): string[] {
    return readdirSync(path.join(this.root, dir), { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .flatMap((entry) => {
        const rel = `${dir}/${entry.name}`
        if (entry.isDirectory()) return this.ignored.has(entry.name) ? [] : this.walk(rel)
        return [rel]
      })
  }
}

/** The message of what `work` throws for a reason the check reports, or "". */
function attempt(work: () => unknown) {
  try {
    work()
    return ""
  } catch (error) {
    if (error instanceof TemplateError || error instanceof ContextTooLarge) return error.message
    if (error instanceof Error && "code" in error) return error.message
    throw error
  }
}

function text(value: unknown) {
  return value === undefined || value === null ? "" : String(value)
}

function section(value: Record<string, unknown>, key: string) {
  const found = value[key]
  return isMapping(found) ? found : {}
}
