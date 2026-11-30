import { Effect, Schema } from "effect"
import { budgetListing, readListing, writeListing, type BudgetOptions } from "./domain.js"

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

/**
 * Rewrites OpenCode's skill list wherever it appears in the system prompt. Parts without one are left as they are,
 * and so is a list this plugin can't read, so a change in OpenCode's format never loses skills.
 */
export function budgetSystemPrompt(
  system: Array<{ readonly type: string; text?: string }>,
  input: {
    readonly whenToUse: (id: string) => string | undefined
    readonly uses: (id: string) => number
    readonly options: BudgetOptions
    /** Whether a skill is offered yet; a skill with `paths` is left out until a matching file is used. */
    readonly visible?: (id: string) => boolean
    /** A name and description that replace OpenCode's for a skill, such as a company-managed one. */
    readonly override?: (id: string) => { readonly name: string; readonly description?: string } | undefined
  },
) {
  for (const part of system) {
    if (part.type !== "text" || part.text === undefined) continue
    const entries = readListing(part.text)
    if (entries === undefined || entries.length === 0) continue
    const shown = entries
      .filter((entry) => input.visible?.(entry.id) ?? true)
      .map((entry) => {
        const replaced = input.override?.(entry.id)
        return replaced === undefined
          ? entry
          : { ...entry, name: replaced.name, description: replaced.description ?? entry.description }
      })
    part.text = writeListing(part.text, budgetListing(shown, input))
  }
}
