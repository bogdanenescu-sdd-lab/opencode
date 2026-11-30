import { Effect, Option, Schema } from "effect"
import { keptSkillsPrompt, skillsToKeep, type KeepOptions, type UsedSkill } from "./domain.js"

const Used = Schema.Struct({ id: Schema.String, name: Schema.String, text: Schema.String, at: Schema.Number })
const Stored = Schema.Array(Used)
const Index = Schema.Record(Schema.String, Schema.Number)
const decodeStored = Schema.decodeUnknownOption(Stored)
const decodeIndex = Schema.decodeUnknownOption(Index)

/** Where the memory is kept across restarts: one value per session, and an index of when each was last used. */
export interface MemoryStore {
  readonly load: (key: string) => Effect.Effect<unknown>
  readonly save: (key: string, value: Schema.Json) => Effect.Effect<void>
  readonly remove: (key: string) => Effect.Effect<void>
}

export interface MemoryLimits {
  /** Sessions kept; the least recently used go first. */
  readonly maxSessions: number
  /** Sessions not used for this long are forgotten. */
  readonly maxAgeMs: number
}

export interface SkillMemory {
  /** Remembers the text a session's model was given for a skill, and keeps it. */
  readonly remember: (sessionID: string, skill: Omit<UsedSkill, "at">) => Effect.Effect<void>
  /**
   * The text to add to the system prompt so skills lost to a summary are followed again, or undefined when none
   * are missing. `conversation` is read only when the session has used a skill.
   */
  readonly reminder: (sessionID: string, conversation: () => string) => Effect.Effect<string | undefined>
}

const sessionKey = (sessionID: string) => `memory:${sessionID}`
const indexKey = "memory:index"

/**
 * The skills each session used, kept in the plugin's storage so a summary after a restart still brings them back.
 * Each skill keeps only as much text as could be attached again. Stored values that can't be read count as empty.
 */
export function createSkillMemory(
  options: KeepOptions,
  store: MemoryStore,
  limits: MemoryLimits,
  now: () => number = Date.now,
): SkillMemory {
  const sessions = new Map<string, Map<string, UsedSkill>>()

  const used = Effect.fn("SkillMemory.used")(function* (sessionID: string) {
    const cached = sessions.get(sessionID)
    if (cached !== undefined) return cached
    const stored = decodeStored(yield* store.load(sessionKey(sessionID)))
    const loaded = new Map(Option.isSome(stored) ? stored.value.map((skill) => [skill.id, skill] as const) : [])
    sessions.set(sessionID, loaded)
    return loaded
  })

  /** Records the session as used now, and forgets the sessions past the limits. */
  const touch = Effect.fn("SkillMemory.touch")(function* (sessionID: string) {
    const decoded = decodeIndex(yield* store.load(indexKey))
    const index = { ...(Option.isSome(decoded) ? decoded.value : {}), [sessionID]: now() }
    const ordered = Object.entries(index).toSorted((a, b) => b[1] - a[1])
    const kept = ordered.filter(([, at], position) => position < limits.maxSessions && now() - at <= limits.maxAgeMs)
    const dropped = ordered.filter(([id]) => !kept.some(([keep]) => keep === id)).map(([id]) => id)
    yield* Effect.forEach(dropped, (id) => {
      sessions.delete(id)
      return store.remove(sessionKey(id))
    })
    yield* store.save(indexKey, Object.fromEntries(kept))
  })

  return {
    remember: Effect.fn("SkillMemory.remember")(function* (sessionID, skill) {
      const skills = yield* used(sessionID)
      // More than this is never attached again, so it isn't worth keeping.
      skills.set(skill.id, { ...skill, text: skill.text.slice(0, options.maxCharsPerSkill), at: now() })
      yield* store.save(
        sessionKey(sessionID),
        [...skills.values()].map((item) => ({ ...item })),
      )
      yield* touch(sessionID)
    }),
    reminder: Effect.fn("SkillMemory.reminder")(function* (sessionID, conversation) {
      const skills = yield* used(sessionID)
      if (skills.size === 0) return undefined
      const kept = skillsToKeep([...skills.values()], conversation(), options)
      return kept.length === 0 ? undefined : keptSkillsPrompt(kept)
    }),
  }
}
