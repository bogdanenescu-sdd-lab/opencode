// The fixed structure of the documents that describe the application: submissions, requirements, specifications,
// architecture decision records (ADRs), stage contracts, rule topics and the adoption assessment. The harness reads
// these files while it builds, so every document of a kind has the same parts in the same order, and each check
// reports every deviation. Ported from gen-harness docformat.py; the formats are described there and in PLANNING.md.

import { isMapping, parseYaml11 } from "./yaml.js"

const FIELD = /^\*\*([A-Za-z][A-Za-z ]*):\*\*[ \t]*(.*)$/
const H2 = /^## +(.*?)\s*$/
const ANCHORED = /^(.*?)\s*\{#([A-Za-z0-9_.:-]+)\}$/
const STATUS = /^Status: (draft|approved)$/
const ADR_ID = /^ADR-\d{4}$/
const ADR_SECTIONS = ["Context", "Decision", "Consequences", "Alternatives considered"]
const ADR_STATUS = ["proposed", "accepted", "superseded"]
const SELECTOR_KEYS = ["kinds", "paths", "slices", "topics"]
const REQUIREMENT_FIELDS: Record<string, [string[], string[]]> = {
  "req-": [["Statement", "Acceptance", "Source"], ["Rationale", "Priority"]],
  "tec-": [["Statement", "Measure", "Source"], ["Rationale", "Priority"]],
}
const SPEC_FIELDS: [string[], string[]] = [["Covers", "Behaviour", "Acceptance"], ["Rules", "Errors", "Notes"]]
const LISTS = ["Acceptance", "Rules", "Errors"]

/** [header mapping, or undefined when there is none or it doesn't parse; the text after it]. */
export function frontMatter(text: string): [Record<string, unknown> | undefined, string] {
  if (!text.startsWith("---")) return [undefined, text]
  const [head, rest] = partition(text.slice(3), "\n---")
  if (rest === undefined) return [undefined, text]
  const after = rest.replace(/^-+/, "").replace(/^\n+/, "")
  const meta = parseOrUndefined(head)
  if (meta === "invalid") return [undefined, rest]
  return [isMapping(meta) ? meta : undefined, after]
}

/** `## heading` -> body, in order. */
export function sections(text: string) {
  const out: [string, string[]][] = []
  for (const line of splitLines(text)) {
    const match = H2.exec(line)
    if (match) out.push([match[1] ?? "", []])
    else out.at(-1)?.[1].push(line)
  }
  return out.map(([head, body]) => [head, body.join("\n").trim()] as [string, string])
}

/** `**Name:** value` fields of a section; a value runs until the next field or `###` heading. */
export function fields(body: string) {
  const out = new Map<string, string[]>()
  let current: string | undefined
  for (const line of splitLines(body)) {
    const match = FIELD.exec(line)
    if (match) {
      current = match[1] ?? ""
      out.set(current, [match[2] ?? ""])
    } else if (line.startsWith("### ")) current = undefined
    else if (current !== undefined) out.get(current)?.push(line)
  }
  return Object.fromEntries([...out].map(([key, value]) => [key, value.join("\n").trim()]))
}

export function items(value: string) {
  return splitLines(value)
    .filter((line) => line.startsWith("- ") && line.slice(2).trim())
    .map((line) => line.slice(2).trim())
}

export function checkRequirements(text: string, rel: string) {
  const problems = header(text, rel)
  for (const [, id, body] of anchoredSections(text, rel, problems)) {
    const prefix = Object.keys(REQUIREMENT_FIELDS).find((item) => id.startsWith(item))
    if (!prefix) {
      problems.push(`${rel}#${id}: a requirement id starts with \`req-\` (business) or \`tec-\` (technical)`)
      continue
    }
    const [required, optional] = REQUIREMENT_FIELDS[prefix] ?? [[], []]
    const found = checkFields(rel, id, body, required, optional, problems)
    if (found.Priority && !["must", "should", "could"].includes(found.Priority))
      problems.push(`${rel}#${id}: **Priority:** is must, should or could`)
    for (const line of splitLines(body).filter((item) => item.startsWith("### ") && item.trim() !== "### Open questions"))
      problems.push(`${rel}#${id}: unexpected heading '${line.trim()}' (only \`### Open questions\` is allowed)`)
  }
  return problems
}

export function checkSpec(text: string, rel: string, requirementIds?: string[]) {
  const problems = header(text, rel)
  for (const [, id, body] of anchoredSections(text, rel, problems)) {
    const found = checkFields(rel, id, body, ...SPEC_FIELDS, problems)
    const covers = (found.Covers ?? "")
      .replaceAll("\n", ",")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
    if (requirementIds && requirementIds.length > 0)
      for (const cover of covers.filter((item) => !requirementIds.includes(item)))
        problems.push(`${rel}#${id}: **Covers:** names '${cover}', which is not a requirement id`)
  }
  return problems
}

const ADR_STATUS_LINE = /^status: (proposed|accepted|superseded)$/gm
const STATUS_KEY = /^\s*["']?status["']?\s*:/gim

/**
 * The status of a decision record, or "" when it is not written the one plain way: a single line
 * `status: proposed|accepted|superseded` in the front matter. YAML allows many spellings of one key; a check that
 * reads one spelling and a loader that reads another would let a model write `accepted` past the check.
 */
export function adrStatus(text: string) {
  const head = text.startsWith("---") ? partition(text.slice(3), "\n---")[0] : ""
  const plain = [...head.matchAll(ADR_STATUS_LINE)].map((match) => match[1])
  const keys = [...head.matchAll(STATUS_KEY)].length
  const meta = frontMatter(text)[0] ?? {}
  return plain.length === 1 && keys === 1 && meta.status === plain[0] ? (plain[0] ?? "") : ""
}

export function parseAdr(text: string) {
  const [meta, body] = frontMatter(text)
  return {
    meta: meta ?? {},
    sections: Object.fromEntries(sections(body)),
    title_line: splitLines(body).find((line) => line.startsWith("# ")) ?? "",
  }
}

export function checkAdr(text: string, rel: string) {
  const [meta, body] = frontMatter(text)
  if (!meta) return [`${rel}: an ADR starts with a front matter block (--- ... ---)`]
  const problems: string[] = []
  const id = "id" in meta ? pyStr(meta.id) : ""
  if (!ADR_ID.test(id)) problems.push(`${rel}: \`id\` must look like ADR-0001`)
  else if (!(rel.split("/").at(-1) ?? "").startsWith(id)) problems.push(`${rel}: the file name must start with its id ${id}`)
  if (!(meta.title ? pyStr(meta.title) : "").trim()) problems.push(`${rel}: \`title\` is missing`)
  if (!adrStatus(text))
    problems.push(
      `${rel}: \`status\` is one of ${ADR_STATUS.join(", ")}, written once as a plain line (\`status: proposed\`): no quotes, no comment after it`,
    )
  if (!/^\d{4}-\d{2}-\d{2}$/.test("date" in meta ? pyStr(meta.date) : "")) problems.push(`${rel}: \`date\` must be YYYY-MM-DD`)
  if (!Array.isArray(meta.requirements)) problems.push(`${rel}: \`requirements\` must be a list of requirement ids (may be empty)`)
  const selector = "applies_to" in meta ? meta.applies_to : {}
  if (
    !isMapping(selector) ||
    Object.keys(selector).some((key) => !SELECTOR_KEYS.includes(key)) ||
    !Object.values(selector).every(Array.isArray)
  )
    problems.push(`${rel}: \`applies_to\` is a mapping of lists; allowed keys: ${[...SELECTOR_KEYS].sort().join(", ")}`)
  const unknown = Object.keys(meta).filter(
    (key) => !["id", "title", "status", "date", "requirements", "applies_to", "supersedes"].includes(key),
  )
  if (unknown.length > 0) problems.push(`${rel}: unknown front matter key(s) ${pyList(unknown.sort())}`)
  const parts = sections(body)
  if (parts.map(([head]) => head).join("\u0000") !== ADR_SECTIONS.join("\u0000"))
    problems.push(`${rel}: sections must be exactly, in this order: ${ADR_SECTIONS.map((item) => `## ${item}`).join(", ")}`)
  for (const [head, content] of parts)
    if (ADR_SECTIONS.includes(head) && !content) problems.push(`${rel}: section '## ${head}' is empty`)
  const title = splitLines(body).find((line) => line.startsWith("# ")) ?? ""
  if (!new RegExp(`^# ${escape(id)}: \\S`).test(title))
    problems.push(`${rel}: the title line must be \`# ${id || "ADR-NNNN"}: <title>\``)
  return problems
}

export function checkAssessment(text: string, rel: string) {
  const [meta, body] = frontMatter(text)
  if (!meta) return [`${rel}: an assessment starts with a front matter block (--- ... ---)`]
  const problems = ["generated", "engine", "profile", "files", "findings"]
    .filter((key) => !(key in meta))
    .map((key) => `${rel}: \`${key}\` is missing`)
  const parts = sections(body)
  if (parts.map(([head]) => head).join("\u0000") !== ["Summary", "Findings", "Roadmap"].join("\u0000"))
    problems.push(`${rel}: sections must be exactly, in this order: ## Summary, ## Findings, ## Roadmap`)
  const findings = Object.fromEntries(parts).Findings ?? ""
  for (const block of findings.split(/^### /m).slice(1)) {
    const found = fields(block)
    const name = (splitLines(block)[0] ?? "").trim()
    for (const field of ["Severity", "Count", "Examples"].filter((item) => !(item in found)))
      problems.push(`${rel}: finding '${name}': **${field}:** is missing`)
    if (!/^\*\*To comply:\*\*/m.test(block)) problems.push(`${rel}: finding '${name}': **To comply:** is missing`)
  }
  return problems
}

export function checkStageContract(text: string, rel: string) {
  const required = ["Inputs", "Process", "Outputs"]
  const order = splitLines(text)
    .map((line) => FIELD.exec(line)?.[1])
    .filter((name): name is string => name !== undefined && required.includes(name))
  return order.join(",") === required.join(",")
    ? []
    : [`${rel}: a stage contract states **Inputs:**, **Process:** and **Outputs:**, in this order`]
}

export function checkSubmission(text: string, rel: string) {
  const [meta, body] = frontMatter(text)
  // A copied stakeholder document, not a submission made through the harness.
  if (!meta) return []
  const problems = meta.kind === "business" || meta.kind === "technical" ? [] : [`${rel}: \`kind\` is business or technical`]
  for (const key of ["title", "author", "submitted"])
    if (!meta[key] || !pyStr(meta[key]).trim()) problems.push(`${rel}: \`${key}\` is missing`)
  if (!body.trimStart().startsWith("# ")) problems.push(`${rel}: the text starts with a \`# title\` line`)
  return problems
}

export function checkRuleTopic(text: string, rel: string) {
  const [meta, body] = frontMatter(text)
  const allowed = ["kinds", "paths", "always", "on_request"]
  const extra = meta ? Object.keys(meta).filter((key) => !allowed.includes(key)) : []
  return [
    ...(extra.length > 0 ? [`${rel}: unknown selector key(s) ${pyList(extra.sort())}`] : []),
    ...(/^\d+\. \S/m.test(body) ? [] : [`${rel}: a rule topic holds numbered rules (\`1. ...\`)`]),
  ]
}

function header(text: string, rel: string) {
  const lines = splitLines(text)
  const titles = lines.filter((line) => line.startsWith("# ")).length
  return [
    ...(lines.length > 0 && STATUS.test(lines[0] ?? "") ? [] : [`${rel}: the first line must be \`Status: draft\` or \`Status: approved\``]),
    ...(titles === 1 ? [] : [`${rel}: exactly one \`# title\` line is required (found ${titles})`]),
  ]
}

function anchoredSections(text: string, rel: string, problems: string[]) {
  const out: [string, string, string][] = []
  const seen = new Set<string>()
  for (const [head, body] of sections(text)) {
    const match = ANCHORED.exec(head)
    if (!match) {
      problems.push(`${rel}: section '${head}' has no {#id}`)
      continue
    }
    const id = match[2] ?? ""
    if (seen.has(id)) problems.push(`${rel}: id '${id}' is used twice`)
    seen.add(id)
    out.push([match[1] ?? "", id, body])
  }
  if (out.length === 0) problems.push(`${rel}: no \`## name {#id}\` section`)
  return out
}

function checkFields(rel: string, id: string, body: string, required: string[], optional: string[], problems: string[]) {
  const found = fields(body)
  for (const name of required) if (!found[name]) problems.push(`${rel}#${id}: **${name}:** is missing or empty`)
  for (const name of Object.keys(found))
    if (!required.includes(name) && !optional.includes(name))
      problems.push(`${rel}#${id}: unknown field **${name}:** (allowed: ${[...required, ...optional].join(", ")})`)
  // gen-harness walks these in Python's set order, which changes between runs (findings.md 8); here: a fixed order.
  for (const name of LISTS.filter((item) => item in found))
    if (found[name] && items(found[name] ?? "").length === 0) problems.push(`${rel}#${id}: **${name}:** must be a list of \`- \` items`)
  return found
}

/** Python's str() of a YAML value: lists and mappings print in Python's notation; True and False capitalised. */
export function pyStr(value: unknown): string {
  if (value === true) return "True"
  if (value === false) return "False"
  if (value === null || value === undefined) return "None"
  if (Array.isArray(value)) return `[${value.map(pyRepr).join(", ")}]`
  if (isMapping(value)) return `{${Object.entries(value).map(([key, item]) => `${pyRepr(key)}: ${pyRepr(item)}`).join(", ")}}`
  return String(value)
}

function pyRepr(value: unknown): string {
  return typeof value === "string" ? `'${value}'` : pyStr(value)
}

export function pyList(values: string[]) {
  return `[${values.map((value) => `'${value}'`).join(", ")}]`
}

/** Python's str.splitlines() for the line endings documents use. */
export function splitLines(text: string) {
  const lines = text.split(/\r\n|\r|\n/)
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines
}

function partition(text: string, separator: string): [string, string | undefined] {
  const index = text.indexOf(separator)
  return index === -1 ? [text, undefined] : [text.slice(0, index), text.slice(index + separator.length)]
}

function parseOrUndefined(text: string): unknown {
  // A header that isn't valid YAML counts as no header, as in gen-harness.
  try {
    return parseYaml11(text)
  } catch {
    return "invalid"
  }
}

function escape(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
