// Converts claude-red (https://github.com/SnailSploit/claude-red) at the commit pinned in upstream.json into this
// plugin's skills: model-agnostic wording, a scope reminder, short list descriptions from summaries.json, and skills
// too large for most models split into an index and parts. The output is deterministic: running it again at the same
// commit changes nothing.
//
//   bun script/sync.ts                 download the pinned commit and convert it
//   bun script/sync.ts --from <dir>    convert an already unpacked copy (offline)
//
// To update: change `commit` in upstream.json, run this, and review the diff and CHANGES.md in a merge request.

import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

/** Skills larger than this are split into an index and parts. */
const SPLIT_AT = 100_000
/** The largest part, in characters: about 15k tokens, so a part fits a model with a 32k context. */
const PART_MAX = 60_000
/** How much of a split skill's opening sections its index keeps. */
const INDEX_INTRO_MAX = 4_000

const SCOPE =
  "> Use this only on systems you own or are explicitly authorised to test. If the scope or rules of engagement are unclear, ask before acting."

/**
 * Mentions of Claude that are facts about the outside world (a tool's probe list, a product in a table), not
 * instructions addressed to the model. Any other mention stops the sync, so a new kind is reviewed, not guessed.
 */
const FACTUAL_MENTIONS = [/Claude 3\.5/, /\[Claude\]\(https:\/\/claude\.ai\/\)/, /GPT-4\/Claude for interpreting/]

const root = path.resolve(import.meta.dir, "..")
const upstream: { repo: string; commit: string; committed: string } = await Bun.file(
  path.join(root, "upstream.json"),
).json()
const summaries: Record<string, string> = await Bun.file(path.join(root, "summaries.json")).json()

const source = await sourceDir()
const skills = (await readSkills(source)).flatMap(convert)
checkSummaries(skills)
const changes = await writeSkills(skills)
await Bun.write(path.join(root, "src/catalog.ts"), catalog(skills))
await Bun.write(path.join(root, "NOTICE"), notice(await Bun.file(path.join(source, "LICENSE")).text()))
if (changes !== undefined) await Bun.write(path.join(root, "CHANGES.md"), changes)
console.log(`${skills.length} skills from ${upstream.repo}@${upstream.commit.slice(0, 10)}`)

interface Upstream {
  readonly id: string
  readonly category: string
  readonly body: string
}

interface Converted {
  readonly id: string
  readonly name: string
  readonly category: string
  readonly description: string
  /** False for parts: they stay out of the model's skill list, and the index names them. */
  readonly autoinvoke: boolean
  readonly content: string
}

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
      const parts = path.dirname(file).split(path.sep)
      const text = await Bun.file(path.join(dir, "Skills", file)).text()
      return { id: parts[1], category: parts[0], body: text.replace(/^---\n[\s\S]*?\n---\n/, "") }
    }),
  )
}

function convert(skill: Upstream): ReadonlyArray<Converted> {
  const body = neutral(skill)
  const title = body.match(/^# (.+)$/m)?.[1]?.trim() ?? skill.id
  const rest = body.replace(/^[\s\S]*?^# .+\n/m, "").trim()
  const content = `# ${title}\n\n${SCOPE}\n\n${rest}\n`
  const base = { id: skill.id, name: title, category: skill.category, description: summaries[skill.id] ?? "" }
  if (content.length <= SPLIT_AT) return [{ ...base, autoinvoke: true, content }]
  return split(base, rest)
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

/** An index skill that lists the parts, and parts of at most PART_MAX characters cut at headings. */
function split(base: Omit<Converted, "autoinvoke" | "content">, rest: string): ReadonlyArray<Converted> {
  // The short sections at the start (claude-red's description, trigger phrases and instructions) go in the index.
  const sections = rest.split(/^(?=## )/m).filter((section) => section.trim().length > 0)
  const leading = sections.reduce(
    (state, section) =>
      state.done || state.length + section.length > INDEX_INTRO_MAX
        ? { ...state, done: true }
        : { count: state.count + 1, length: state.length + section.length, done: false },
    { count: 0, length: 0, done: false },
  ).count
  const intro = sections.slice(0, leading).join("").trim()
  const chunks = sections.slice(leading).flatMap((section) => fit(section, ["### ", "#### "]))
  const groups = chunks.reduce<Array<Array<string>>>((all, chunk) => {
    const last = all.at(-1)
    if (last && last.join("").length + chunk.length <= PART_MAX) last.push(chunk)
    else all.push([chunk])
    return all
  }, [])
  const parts = groups.map((group, index) => {
    const number = index + 1
    const id = `${base.id}-part-${number}`
    const covers = [...new Set(group.flatMap((chunk) => chunk.match(/^## (.+)$/m)?.[1]?.trim() ?? []))]
    return {
      ...base,
      id,
      name: `${base.name} (part ${number} of ${groups.length})`,
      description: `Part ${number} of ${groups.length} of ${base.id}: ${truncate(covers.join("; "), 150)}`,
      autoinvoke: false,
      covers,
      content:
        `# ${base.name} (part ${number} of ${groups.length})\n\n${SCOPE}\n\n` +
        `This is part ${number} of ${groups.length} of the \`${base.id}\` skill. Its index lists what each part covers.\n\n` +
        `${group.join("").trim()}\n`,
    }
  })
  const table = parts.map((part, index) => `| \`${part.id}\` | ${part.covers.join("; ") || `(continued from part ${index})`} |`)
  const index = {
    ...base,
    autoinvoke: true,
    content:
      `# ${base.name}\n\n${SCOPE}\n\n${intro}\n\n## Parts\n\n` +
      `This skill is split into ${parts.length} parts so that each fits in a model's context. Load only the part that ` +
      `covers what you need, with the skill tool (for example \`${parts[0].id}\`), or run \`/${parts[0].id}\`.\n\n` +
      `| Part | Covers |\n| --- | --- |\n${table.join("\n")}\n`,
  }
  return [index, ...parts.map(({ covers: _covers, ...part }) => part)]
}

/**
 * Cuts a section that is larger than PART_MAX at the next heading level down, then at blank lines outside code blocks.
 * Pieces after the first repeat the section's heading, marked as continued.
 */
function fit(section: string, levels: ReadonlyArray<string>): ReadonlyArray<string> {
  if (section.length <= PART_MAX) return [section]
  const heading = section.match(/^## (.+)$/m)?.[1]?.trim()
  const level = levels[0]
  const pieces = level
    ? section.split(new RegExp(`^(?=${level})`, "m")).flatMap((piece) => fit(piece, levels.slice(1)))
    : paragraphs(section)
  const packed = pieces.reduce<Array<string>>((all, piece) => {
    const last = all.at(-1)
    if (last !== undefined && last.length + piece.length <= PART_MAX) all[all.length - 1] = last + piece
    else all.push(piece)
    return all
  }, [])
  return packed.map((piece, index) =>
    index === 0 || heading === undefined || piece.startsWith("## ") ? piece : `## ${heading} (continued)\n\n${piece}`,
  )
}

/** Splits text at blank lines that are not inside a fenced code block, into pieces of at most PART_MAX. */
function paragraphs(text: string): ReadonlyArray<string> {
  const lines = text.split(/(?<=\n)/)
  const result = lines.reduce(
    (state, line) => {
      const fenced = /^\s*(```|~~~)/.test(line) ? !state.fenced : state.fenced
      const boundary = !state.fenced && line.trim() === "" && state.current.length > 0
      if (boundary && state.current.length + line.length > PART_MAX * 0.9)
        return { pieces: [...state.pieces, state.current + line], current: "", fenced }
      return { pieces: state.pieces, current: state.current + line, fenced }
    },
    { pieces: [] as Array<string>, current: "", fenced: false },
  )
  return result.current.length > 0 ? [...result.pieces, result.current] : result.pieces
}

function truncate(text: string, max: number) {
  if (text.length <= max) return text
  return `${text.slice(0, max).replace(/\s+\S*$/, "")}…`
}

/** Every top-level skill needs a one-line summary for the model's skill list, and every summary a skill. */
function checkSummaries(all: ReadonlyArray<Converted>) {
  const ids = new Set(all.filter((skill) => skill.autoinvoke).map((skill) => skill.id))
  const missing = [...ids].filter((id) => !(id in summaries))
  const stale = Object.keys(summaries).filter((id) => !ids.has(id))
  if (missing.length > 0 || stale.length > 0)
    throw new Error(
      [
        missing.length > 0 ? `Add a summary to summaries.json for: ${missing.join(", ")}` : "",
        stale.length > 0 ? `Remove summaries for skills claude-red no longer has: ${stale.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
}

/** Replaces src/skills with the converted skills and describes what changed since the last sync. */
async function writeSkills(all: ReadonlyArray<Converted>) {
  const dir = path.join(root, "src/skills")
  const before = new Map(
    await Promise.all(
      (await readdir(dir).catch(() => [] as Array<string>))
        .filter((file) => file.endsWith(".md"))
        .map(async (file) => [file.slice(0, -3), await Bun.file(path.join(dir, file)).text()] as const),
    ),
  )
  await rm(dir, { recursive: true, force: true })
  await Promise.all(all.map((skill) => Bun.write(path.join(dir, `${skill.id}.md`), skill.content)))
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
  const name = (id: string) => id.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase())
  return [
    `// Generated by script/sync.ts from ${upstream.repo} at ${upstream.commit}. Do not edit by hand.`,
    "",
    '/// <reference path="./markdown.d.ts" />',
    "",
    ...all.map((skill) => `import ${name(skill.id)} from "./skills/${skill.id}.md" with { type: "text" }`),
    "",
    "export interface RedSkill {",
    "  readonly id: string",
    "  readonly name: string",
    "  /** claude-red's category folder, such as `web` or `wireless`. */",
    "  readonly category: string",
    "  /** What the model reads to decide when to load the skill. */",
    "  readonly description: string",
    "  /** False for the parts of a split skill: the model finds them through the skill's index. */",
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
  ].join("\n")
}

function notice(license: string) {
  return [
    `The skills in src/skills are converted from claude-red (https://github.com/${upstream.repo}),`,
    `commit ${upstream.commit} (${upstream.committed}), by script/sync.ts: wording addressed to Claude removed, a scope`,
    "reminder added, and skills too large for most models split into an index and parts. claude-red's licence follows.",
    "",
    license.trim(),
    "",
  ].join("\n")
}
