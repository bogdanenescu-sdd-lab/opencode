// Keeps OpenCode's list of skills in the system prompt within a size budget, the way Claude Code does: each
// description is capped, `when_to_use` is added to it, and when the list is still too long, the least-used skills
// lose their descriptions first. Their IDs and names stay, so the model can still load them.

export interface ListedEntry {
  readonly id: string
  readonly name: string
  readonly description: string
}

export interface BudgetOptions {
  /** Longest description kept for one skill, `when_to_use` included. */
  readonly maxDescriptionChars: number
  /** Most characters all descriptions together may take. */
  readonly budgetChars: number
}

const block = /<available_skills>\n([\s\S]*?)<\/available_skills>/
const entry =
  /  <skill>\n    <id>([\s\S]*?)<\/id>\n    <name>([\s\S]*?)<\/name>\n    <description>([\s\S]*?)<\/description>\n  <\/skill>\n?/g

/** The skills in OpenCode's `<available_skills>` block, or undefined when the text has none. */
export function readListing(text: string): ReadonlyArray<ListedEntry> | undefined {
  const match = block.exec(text)
  if (!match) return undefined
  return [...match[1].matchAll(entry)].map((found) => ({ id: found[1], name: found[2], description: found[3] }))
}

/**
 * Every skill entry in a text, wherever it is. OpenCode's skill list and the updates it sends later in a session ("New
 * skills are available...", "The following skills have changed...") use the same entry form.
 */
export function readEntries(text: string): ReadonlyArray<ListedEntry> {
  return [...text.matchAll(entry)].map((found) => ({ id: found[1], name: found[2], description: found[3] }))
}

/** The text with each skill entry replaced by `replace`'s, or left out when it returns undefined. */
export function rewriteEntries(text: string, replace: (entry: ListedEntry) => ListedEntry | undefined) {
  return text.replace(entry, (match, id: string, name: string, description: string) => {
    const next = replace({ id, name, description })
    if (next === undefined) return ""
    return `${renderEntry(next)}${match.endsWith("\n") ? "\n" : ""}`
  })
}

function renderEntry(item: ListedEntry) {
  return [
    "  <skill>",
    `    <id>${item.id}</id>`,
    `    <name>${item.name}</name>`,
    ...(item.description === "" ? [] : [`    <description>${item.description}</description>`]),
    "  </skill>",
  ].join("\n")
}

/** The text with its `<available_skills>` block rebuilt from `entries`, in OpenCode's format. */
export function writeListing(text: string, entries: ReadonlyArray<ListedEntry>) {
  const rendered = entries
    .map((item) =>
      [
        "  <skill>",
        `    <id>${item.id}</id>`,
        `    <name>${item.name}</name>`,
        ...(item.description === "" ? [] : [`    <description>${item.description}</description>`]),
        "  </skill>",
      ].join("\n"),
    )
    .join("\n")
  return text.replace(block, () => `<available_skills>\n${rendered}\n</available_skills>`)
}

/**
 * Applies `when_to_use` and the budget. Skills keep their order. When the descriptions are over budget, they are
 * removed from the least-used skills first (ties broken by the longest description), until they fit.
 */
export function budgetListing(
  entries: ReadonlyArray<ListedEntry>,
  input: {
    readonly whenToUse: (id: string) => string | undefined
    readonly uses: (id: string) => number
    readonly options: BudgetOptions
  },
): ReadonlyArray<ListedEntry> {
  const capped = entries.map((item) => {
    const extra = input.whenToUse(item.id)
    const full = extra === undefined ? item.description : `${item.description}\nWhen to use: ${extra}`
    return { ...item, description: cap(full, input.options.maxDescriptionChars) }
  })
  const total = capped.reduce((sum, item) => sum + item.description.length, 0)
  if (total <= input.options.budgetChars) return capped
  const order = capped
    .map((item, index) => ({ index, uses: input.uses(item.id), length: item.description.length }))
    .toSorted((a, b) => a.uses - b.uses || b.length - a.length)
  const { dropped } = order.reduce(
    (state, item) =>
      state.total <= input.options.budgetChars
        ? state
        : { total: state.total - item.length, dropped: new Set([...state.dropped, item.index]) },
    { total, dropped: new Set<number>() },
  )
  return capped.map((item, index) => (dropped.has(index) ? { ...item, description: "" } : item))
}

function cap(text: string, max: number) {
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}
