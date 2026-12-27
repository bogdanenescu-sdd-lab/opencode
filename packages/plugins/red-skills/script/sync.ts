// Converts claude-red (https://github.com/SnailSploit/claude-red) at the commit pinned in upstream.json into this
// plugin's skills: model-agnostic wording, a scope reminder, hierarchical command names (`red:<area>:<topic>`) from
// names.json, a syntax hint per command from hints.json, short list descriptions from summaries.json, and the long
// courses split into one section per chapter as listed in sections.json. The output is deterministic: running it again
// at the same commit changes nothing.
//
//   bun script/sync.ts                 download the pinned commit and convert it
//   bun script/sync.ts --from <dir>    convert an already unpacked copy (offline)
//
// To update: change `commit` in upstream.json, run this, and review the diff and CHANGES.md in a merge request.

import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

/** A skill larger than this must be split into sections in sections.json. */
const SPLIT_AT = 100_000
/** The largest section, in characters: about 21k tokens, so a section fits a model with a 32k context. */
const SECTION_MAX = 85_000
/** Course headings every chapter has, left out of a section's description. */
const BOILERPLATE = /^(Deliverables|Practical Exercises?|Key Takeaways|Discussion Questions|Context\b)/

/** The syntax hint of a course section. */
const SECTION_HINT = "[question or task]"

const SCOPE =
  "> Use this only on systems you own or are explicitly authorised to test. If the scope or rules of engagement are unclear, ask before acting."

/** The areas, in the order the overview lists them. Every command's second name segment must be one of them. */
const AREAS: Record<string, string> = {
  recon: "Reconnaissance",
  web: "Web applications",
  api: "APIs",
  auth: "Authentication and tokens",
  net: "Network",
  crypto: "Cryptography and TLS",
  ad: "Active Directory",
  wifi: "Wi-Fi",
  radio: "Bluetooth and radio",
  device: "IoT and mobile devices",
  cloud: "Cloud and containers",
  supply: "Supply chain and CI/CD",
  access: "Initial access and social engineering",
  post: "Post-exploitation",
  ops: "Red team operations",
  ai: "AI and LLMs",
  exploit: "Exploit development and fuzzing",
  win: "Windows internals courses",
}

/**
 * Mentions of Claude that are facts about the outside world (a tool's probe list, a product in a table), not
 * instructions addressed to the model. Any other mention stops the sync, so a new kind is reviewed, not guessed.
 */
const FACTUAL_MENTIONS = [/Claude 3\.5/, /\[Claude\]\(https:\/\/claude\.ai\/\)/, /GPT-4\/Claude for interpreting/]

const root = path.resolve(import.meta.dir, "..")
const upstream: { repo: string; commit: string; committed: string } = await Bun.file(
  path.join(root, "upstream.json"),
).json()
const names: Record<string, string> = await Bun.file(path.join(root, "names.json")).json()
const summaries: Record<string, string> = await Bun.file(path.join(root, "summaries.json")).json()
const hints: Record<string, [string, string]> = await Bun.file(path.join(root, "hints.json")).json()
const sections: Record<string, Record<string, Section>> = await Bun.file(path.join(root, "sections.json")).json()

const source = await sourceDir()
const upstreamSkills = await readSkills(source)
checkData(upstreamSkills)
const converted = upstreamSkills.flatMap(convert)
const skills = [overview(converted), ...converted]
const changes = await writeSkills(skills)
await Bun.write(path.join(root, "src/catalog.ts"), catalog(skills))
await Bun.write(path.join(root, "COMMANDS.md"), commandsFile(converted))
await Bun.write(path.join(root, "NOTICE"), notice(await Bun.file(path.join(source, "LICENSE")).text()))
if (changes !== undefined) await Bun.write(path.join(root, "CHANGES.md"), changes)
console.log(`${skills.length} skills from ${upstream.repo}@${upstream.commit.slice(0, 10)}`)

interface Upstream {
  /** claude-red's skill ID, such as `offensive-sqli`. */
  readonly id: string
  readonly body: string
}

interface Converted {
  /** The command name, such as `red:web:sqli`. */
  readonly id: string
  readonly name: string
  /** The area: the second segment of the ID. */
  readonly category: string
  readonly description: string
  readonly hint?: string
  /** False for course sections and the overview: they stay out of the model's skill list. */
  readonly autoinvoke: boolean
  readonly content: string
}

/** A course section: the heading its chapter starts with, or that and where to cut an oversized chapter in two. */
type Section = string | { readonly start: string; readonly split: Record<string, string> }

async function sourceDir() {
  const from = process.argv.indexOf("--from")
  if (from !== -1) return path.resolve(process.argv[from + 1])
  const dir = await mkdtemp(path.join(os.tmpdir(), "red-skills-"))
  process.on("exit", () => void rm(dir, { recursive: true, force: true }))
  const response = await fetch(`https://codeload.github.com/${upstream.repo}/tar.gz/${upstream.commit}`)
  if (!response.ok) throw new Error(`Download failed: ${response.status} ${response.statusText}`)
  await Bun.write(path.join(dir, "src.tgz"), response)
  // Only unpacked: nothing in the download is run.
  await Bun.$`tar xzf ${path.join(dir, "src.tgz")} -C ${dir} --strip-components=1`.quiet()
  return dir
}

async function readSkills(dir: string): Promise<ReadonlyArray<Upstream>> {
  const files = (await readdir(path.join(dir, "Skills"), { recursive: true }))
    .filter((file) => path.basename(file) === "SKILL.md")
    .toSorted()
  return Promise.all(
    files.map(async (file) => {
      const text = await Bun.file(path.join(dir, "Skills", file)).text()
      return { id: path.basename(path.dirname(file)), body: text.replace(/^---\n[\s\S]*?\n---\n/, "") }
    }),
  )
}

function convert(skill: Upstream): ReadonlyArray<Converted> {
  const id = names[skill.id]
  const body = neutral(skill)
  const title = body.match(/^# (.+)$/m)?.[1]?.trim() ?? id
  const rest = body.replace(/^[\s\S]*?^# .+\n/m, "").trim()
  const [hint, example] = hints[id]
  const base = { id, name: title, category: areaOf(id), description: summaries[id], hint }
  const course = sections[id]
  if (course !== undefined) return splitCourse(base, example, rest, course)
  const content = render({ ...base, example, body: rest })
  if (content.length > SPLIT_AT)
    throw new Error(`${id} is ${content.length} characters: list its chapters in sections.json to split it`)
  return [{ ...base, autoinvoke: true, content }]
}

/** Removes the parts of claude-red's template that address Claude, and checks nothing else does. */
function neutral(skill: Upstream) {
  const text = skill.body
    .replace(/^# SKILL: /m, "# ")
    .replace(/^## Metadata\n[\s\S]*?(?=^## )/m, "")
    .replace(/^## Instructions for Claude$/m, "## Instructions")
  const unexpected = text
    .split("\n")
    .map((line, index) => ({ line, number: index + 1 }))
    .filter((item) => /\bClaude\b/.test(item.line) && !FACTUAL_MENTIONS.some((pattern) => pattern.test(item.line)))
  if (unexpected.length > 0)
    throw new Error(
      `${skill.id} mentions Claude in a way the sync doesn't know. Rewrite it in neutral() or add it to FACTUAL_MENTIONS:\n` +
        unexpected.map((item) => `  line ${item.number}: ${item.line.trim()}`).join("\n"),
    )
  return text
}

/**
 * A skill's file: the syntax hint as frontmatter for the `skills` plugin, the title, the scope reminder, how to run it
 * with what was typed after the command, then the body with its dollar signs protected from argument filling.
 */
function render(input: {
  readonly id: string
  readonly name: string
  readonly hint?: string
  readonly example?: string
  readonly lead?: string
  readonly body: string
}) {
  const usage = input.hint === undefined ? `/${input.id}` : `/${input.id} ${input.hint}`
  const example = input.example === undefined ? "" : `, for example \`/${input.id} ${input.example}\``
  return [
    ...(input.hint === undefined ? [] : ["---", `argument-hint: ${JSON.stringify(input.hint)}`, "---"]),
    `# ${input.name}`,
    "",
    SCOPE,
    "",
    `> Command: \`${usage}\`${example}. If no input follows, or it still reads as a placeholder, take the target from ` +
      "the conversation, or ask for it and its scope. Input: $ARGUMENTS",
    "",
    ...(input.lead === undefined ? [] : [input.lead, ""]),
    protect(input.body),
    "",
  ].join("\n")
}

/**
 * The `skills` plugin fills `$ARGUMENTS`, `$0`..`$9` and reads `\$` as a literal `$` when a skill runs as a command.
 * The skills' shell examples use `$1`, `awk '{print $5}'` and `\${{`, so those are escaped to come out unchanged.
 */
function protect(body: string) {
  return body.replace(/\\\$|\$(?=\d|ARGUMENTS\b)/g, (match) => (match === "\\$" ? "\\\\$" : "\\$"))
}

/** A course: an index command with the chapters before the first section, and one command per chapter. */
function splitCourse(
  base: Omit<Converted, "autoinvoke" | "content">,
  example: string,
  rest: string,
  course: Record<string, Section>,
): ReadonlyArray<Converted> {
  const chapters = cut(rest, "## ")
  const starts = Object.entries(course)
    .map(([name, section]) => {
      const prefix = typeof section === "string" ? section : section.start
      const found = chapters.flatMap((chapter, index) => (chapter.heading.startsWith(prefix) ? [index] : []))
      if (found.length !== 1)
        throw new Error(`${base.id}: section "${name}" must match one chapter heading starting "${prefix}"`)
      return { name, section, index: found[0] }
    })
    .toSorted((a, b) => a.index - b.index)
  const groups = starts.map((start, position) => ({
    ...start,
    chapters: chapters.slice(start.index, starts[position + 1]?.index ?? chapters.length),
  }))
  const parts = groups
    .filter((group) => group.name !== "index")
    .flatMap((group) => {
      const text = group.chapters.map((chapter) => chapter.text).join("")
      const title = group.chapters[0].heading
      const pieces =
        typeof group.section === "string"
          ? [{ id: `${base.id}:${group.name}`, label: title, text }]
          : splitChapter(base.id, group.name, group.section.split, text).map((piece) => ({
              id: `${base.id}:${group.name}:${piece.name}`,
              label: `${title} (${piece.name})`,
              text: piece.text,
            }))
      return pieces.map((piece) => {
        const covers = cut(piece.text, "### ").flatMap((sub) =>
          sub.heading === "" || BOILERPLATE.test(sub.heading) ? [] : [sub.heading],
        )
        const content = render({
          id: piece.id,
          name: `${base.name}: ${piece.label}`,
          hint: SECTION_HINT,
          lead: `This is one section of the \`${base.id}\` course. Run \`/${base.id}\` for the list of its sections.`,
          body: piece.text.trim(),
        })
        if (content.length > SECTION_MAX)
          throw new Error(`${piece.id} is ${content.length} characters: split it in sections.json`)
        return {
          id: piece.id,
          name: `${base.name}: ${piece.label}`,
          category: base.category,
          description: truncate(`${piece.label}: ${covers.join("; ")}`, 200),
          hint: SECTION_HINT,
          autoinvoke: false,
          label: piece.label,
          content,
        }
      })
    })
  const intro = chapters
    .slice(0, starts[0].index)
    .concat(groups.filter((group) => group.name === "index").flatMap((group) => group.chapters))
    .map((chapter) => chapter.text)
    .join("")
    .trim()
  const table = parts.map((part) => `| \`/${part.id}\` | ${part.label} |`)
  const index = {
    ...base,
    autoinvoke: true,
    content: render({
      ...base,
      example,
      body:
        `${intro}\n\n## Sections\n\n` +
        `This course is split into one section per chapter so that each fits in a model's context. Load only the ` +
        `section that covers what you need, with the skill tool (for example \`${parts[0].id}\`), or run its command.\n\n` +
        `| Command | Covers |\n| --- | --- |\n${table.join("\n")}`,
    }),
  }
  return [index, ...parts.map(({ label: _label, ...part }) => part)]
}

/** Cuts an oversized chapter in two or more at the `###` headings named in sections.json. */
function splitChapter(id: string, name: string, split: Record<string, string>, text: string) {
  const subs = cut(text, "### ")
  const starts = Object.entries(split).map(([piece, prefix]) => {
    const index = prefix === "" ? 0 : subs.findIndex((sub) => sub.heading.startsWith(prefix))
    if (index === -1) throw new Error(`${id}:${name}: no "### ${prefix}" heading to split at`)
    return { piece, index }
  })
  return starts.map((start, position) => ({
    name: start.piece,
    text: subs
      .slice(start.index, starts[position + 1]?.index ?? subs.length)
      .map((sub) => sub.text)
      .join(""),
  }))
}

/** Splits text at headings of one level that are outside fenced code blocks. Text before the first has heading "". */
function cut(text: string, level: string) {
  const lines = text.split(/(?<=\n)/)
  const state = lines.reduce(
    (state, line) => {
      const fence = /^\s*(```|~~~)/.test(line)
      if (!state.fenced && line.startsWith(level))
        return { pieces: [...state.pieces, { heading: line.slice(level.length).trim(), text: line }], fenced: false }
      const last = state.pieces[state.pieces.length - 1]
      last.text += line
      return { pieces: state.pieces, fenced: fence ? !state.fenced : state.fenced }
    },
    { pieces: [{ heading: "", text: "" }], fenced: false },
  )
  return state.pieces.filter((piece) => piece.heading !== "" || piece.text.trim() !== "")
}

/** `/red`: every command by area, for the user. */
function overview(all: ReadonlyArray<Converted>): Converted {
  return {
    id: "red",
    name: "Red skills: command overview",
    category: "overview",
    description: "Lists every red skill command by area, with its syntax",
    hint: "[area]",
    autoinvoke: false,
    content: render({
      id: "red",
      name: "Red skills: command overview",
      hint: "[area]",
      example: "web",
      lead:
        "Show the user the overview below as it is. If an area was given as input, show only that area's tables. " +
        "Do not run anything.",
      body: commandTables(all),
    }),
  }
}

function commandsFile(all: ReadonlyArray<Converted>) {
  return [
    "# Red skill commands",
    "",
    "Generated by `script/sync.ts`. Do not edit by hand.",
    "",
    commandTables(all),
    "",
  ].join("\n")
}

function commandTables(all: ReadonlyArray<Converted>) {
  const intro = [
    "Commands are named `/red:<area>:<topic>`: type `/red:<area>:` to list one area. Long courses have one command per",
    "chapter, `/red:<area>:<course>:<section>`. Arguments in `<>` are needed and those in `[]` are optional; the skill",
    "asks for anything missing.",
  ].join("\n")
  const areas = Object.entries(AREAS).map(([area, title]) => {
    const order = Object.values(names)
    const top = all
      .filter((skill) => skill.category === area && skill.autoinvoke)
      .toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
    const parts = top.flatMap((course) => all.filter((skill) => !skill.autoinvoke && parentOf(skill.id) === course.id))
    const rows = top.map((skill) => `| \`/${skill.id}\` | \`${skill.hint}\` | ${skill.description} |`)
    const sectionRows = parts.map((skill) => `| \`/${skill.id}\` | ${skill.description.replace(/\|/g, "\\|")} |`)
    return [
      `## ${title} (\`red:${area}\`)`,
      "",
      "| Command | Syntax | Covers |",
      "| --- | --- | --- |",
      ...rows,
      ...(parts.length === 0
        ? []
        : [
            "",
            `### Course sections (syntax \`${SECTION_HINT}\`)`,
            "",
            "| Command | Covers |",
            "| --- | --- |",
            ...sectionRows,
          ]),
    ].join("\n")
  })
  return [intro, ...areas].join("\n\n")
}

function parentOf(id: string) {
  return id.split(":").slice(0, 3).join(":")
}

function areaOf(id: string) {
  return id.split(":")[1]
}

function truncate(text: string, max: number) {
  if (text.length <= max) return text
  return `${text.slice(0, max).replace(/\s+\S*$/, "")}…`
}

/** Every claude-red skill needs a name, and every name a hint and a summary; nothing may be left over. */
function checkData(all: ReadonlyArray<Upstream>) {
  const ids = all.map((skill) => skill.id)
  const mapped = ids.flatMap((id) => names[id] ?? [])
  const problems = [
    ...ids.filter((id) => names[id] === undefined).map((id) => `Add a command name to names.json for ${id}`),
    ...Object.keys(names)
      .filter((id) => !ids.includes(id))
      .map((id) => `Remove ${id} from names.json: claude-red no longer has it`),
    ...mapped
      .filter((id) => !/^red:[a-z0-9]+:[a-z0-9-]+$/.test(id) || AREAS[areaOf(id)] === undefined)
      .map((id) => `${id} in names.json must be red:<area>:<topic> with an area listed in AREAS`),
    ...mapped.filter((id, index) => mapped.indexOf(id) !== index).map((id) => `${id} is used twice in names.json`),
    ...mapped
      .filter((id) => hints[id] === undefined)
      .map((id) => `Add a syntax hint and example to hints.json for ${id}`),
    ...mapped.filter((id) => summaries[id] === undefined).map((id) => `Add a summary to summaries.json for ${id}`),
    ...[...Object.keys(hints), ...Object.keys(summaries), ...Object.keys(sections)]
      .filter((id) => !mapped.includes(id))
      .map((id) => `Remove ${id} from hints.json, summaries.json or sections.json: no skill has that name`),
  ]
  if (problems.length > 0) throw new Error([...new Set(problems)].join("\n"))
}

/** Where a skill's file lives: `red:win:mitigations:stack:cookies` is `win/mitigations/stack/cookies.md`. */
function fileOf(id: string) {
  return id === "red" ? "overview.md" : `${id.split(":").slice(1).join("/")}.md`
}

function idOf(file: string) {
  const name = file.slice(0, -3)
  if (name === "overview") return "red"
  return name.includes("/") ? `red:${name.split("/").join(":")}` : name
}

/** Replaces src/skills with the converted skills and describes what changed since the last sync. */
async function writeSkills(all: ReadonlyArray<Converted>) {
  const dir = path.join(root, "src/skills")
  const before = new Map(
    await Promise.all(
      (await readdir(dir, { recursive: true }).catch(() => [] as Array<string>))
        .map((file) => file.split(path.sep).join("/"))
        .filter((file) => file.endsWith(".md"))
        .map(async (file) => [idOf(file), await Bun.file(path.join(dir, file)).text()] as const),
    ),
  )
  await rm(dir, { recursive: true, force: true })
  await Promise.all(all.map((skill) => Bun.write(path.join(dir, fileOf(skill.id)), skill.content)))
  const after = new Map(all.map((skill) => [skill.id, skill.content] as const))
  const added = [...after.keys()].filter((id) => !before.has(id))
  const removed = [...before.keys()].filter((id) => !after.has(id))
  const changed = [...after.keys()].filter((id) => before.has(id) && before.get(id) !== after.get(id))
  const list = (title: string, ids: ReadonlyArray<string>) =>
    ids.length === 0 ? [] : [`## ${title}`, "", ...ids.map((id) => `- \`${id}\``), ""]
  // A rerun that changes nothing leaves CHANGES.md as the last real sync wrote it.
  if (before.size > 0 && added.length + removed.length + changed.length === 0) return undefined
  return [
    "# Changes in the last sync",
    "",
    `From ${upstream.repo} at ${upstream.commit} (${upstream.committed}).`,
    "",
    ...(before.size === 0
      ? ["First sync.", ""]
      : [...list("Added", added), ...list("Removed", removed), ...list("Changed", changed)]),
  ].join("\n")
}

function catalog(all: ReadonlyArray<Converted>) {
  const name = (id: string) => id.replace(/[:-]([a-z0-9])/g, (_, char: string) => char.toUpperCase())
  return [
    `// Generated by script/sync.ts from ${upstream.repo} at ${upstream.commit}. Do not edit by hand.`,
    "",
    '/// <reference path="./markdown.d.ts" />',
    "",
    ...all.map((skill) => `import ${name(skill.id)} from "./skills/${fileOf(skill.id)}" with { type: "text" }`),
    "",
    "export interface RedSkill {",
    "  /** The command name, such as `red:web:sqli`. */",
    "  readonly id: string",
    "  readonly name: string",
    "  /** The area, such as `web` or `wifi`, or `overview` for `/red`. */",
    "  readonly category: string",
    "  /** What the model reads to decide when to load the skill. */",
    "  readonly description: string",
    "  /** False for course sections and the overview: they stay out of the model's skill list. */",
    "  readonly autoinvoke: boolean",
    "  readonly content: string",
    "}",
    "",
    "export const redSkills: ReadonlyArray<RedSkill> = [",
    ...all.map(
      (skill) =>
        `  { id: ${JSON.stringify(skill.id)}, name: ${JSON.stringify(skill.name)}, category: ${JSON.stringify(skill.category)}, description: ${JSON.stringify(skill.description)}, autoinvoke: ${skill.autoinvoke}, content: ${name(skill.id)} },`,
    ),
    "]",
    "",
    "/** claude-red's skill IDs, which were the command names before the red:<area>:<topic> names, and the command each became. */",
    "export const renamed: Readonly<Record<string, string>> = {",
    ...Object.entries(names).map(([old, id]) => `  ${JSON.stringify(old)}: ${JSON.stringify(id)},`),
    "}",
    "",
  ].join("\n")
}

function notice(license: string) {
  return [
    `The skills in src/skills are converted from claude-red (https://github.com/${upstream.repo}),`,
    `commit ${upstream.commit} (${upstream.committed}), by script/sync.ts: wording addressed to Claude removed, a scope`,
    "reminder and a syntax hint added, the skills renamed into red:<area>:<topic> commands, and the long courses split",
    "into one section per chapter. claude-red's licence follows.",
    "",
    license.trim(),
    "",
  ].join("\n")
}
