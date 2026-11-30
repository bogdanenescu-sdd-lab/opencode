import { Effect, Schema } from "effect"
import { budgetListing, readEntries, rewriteEntries, type BudgetOptions } from "./domain.js"

/** Skill fields this feature applies. */
export const appliedFields = ["when_to_use"] as const

const Counts = Schema.Record(Schema.String, Schema.Number)
const decodeCounts = Schema.decodeUnknownOption(Counts)

export interface UsagePorts {
  readonly load: () => Effect.Effect<unknown>
  readonly save: (counts: Record<string, number>) => Effect.Effect<void>
}

export interface Usage {
  /** Counts one use of a skill, by the model or with `/skill-name`, and keeps the counts. */
  readonly record: (id: string) => Effect.Effect<void>
  readonly uses: (id: string) => number
}

/** How often each skill has been used, kept across restarts. Counts that can't be read start again from zero. */
export const createUsage = Effect.fn("SkillUsage.create")(function* (ports: UsagePorts) {
  const loaded = decodeCounts(yield* ports.load())
  const counts = new Map(Object.entries(loaded._tag === "Some" ? loaded.value : {}))
  const usage: Usage = {
    record: (id) =>
      Effect.suspend(() => {
        counts.set(id, (counts.get(id) ?? 0) + 1)
        return ports.save(Object.fromEntries(counts))
      }),
    uses: (id) => counts.get(id) ?? 0,
  }
  return usage
})

export interface ListingRules {
  readonly whenToUse: (id: string) => string | undefined
  readonly uses: (id: string) => number
  readonly options: BudgetOptions
  /** Whether a skill is offered yet; a skill with `paths` is left out until a matching file is used. */
  readonly visible?: (id: string) => boolean
  /** A name and description that replace OpenCode's for a skill, such as a company-managed one. */
  readonly override?: (id: string) => { readonly name: string; readonly description?: string } | undefined
}

/**
 * Applies the rules to every skill entry in `texts`: the system prompt's list and the updates OpenCode adds to the
 * conversation when skills appear or change mid-session. The budget counts each skill once, across all of them, and
 * a skill that isn't offered yet is left out of each. Texts without entries come back as they are, and so does a list
 * in a form this plugin can't read, so a change in OpenCode's format never loses skills.
 */
export function budgetSkillLists(texts: ReadonlyArray<string>, rules: ListingRules): ReadonlyArray<string> {
  const latest = new Map(texts.flatMap(readEntries).map((entry) => [entry.id, entry] as const))
  if (latest.size === 0) return texts
  const shown = [...latest.values()]
    .filter((entry) => rules.visible?.(entry.id) ?? true)
    .map((entry) => {
      const replaced = rules.override?.(entry.id)
      return replaced === undefined
        ? entry
        : { ...entry, name: replaced.name, description: replaced.description ?? entry.description }
    })
  const budgeted = new Map(budgetListing(shown, rules).map((entry) => [entry.id, entry] as const))
  return texts.map((text) =>
    readEntries(text).length === 0 ? text : rewriteEntries(text, (entry) => budgeted.get(entry.id)),
  )
}

/** Applies the rules to the system prompt's parts only. */
export function budgetSystemPrompt(system: Array<{ readonly type: string; text?: string }>, rules: ListingRules) {
  const texts = system.map((part) => (part.type === "text" ? (part.text ?? "") : ""))
  const rewritten = budgetSkillLists(texts, rules)
  system.forEach((part, index) => {
    if (part.type === "text" && part.text !== undefined) part.text = rewritten[index]
  })
}
