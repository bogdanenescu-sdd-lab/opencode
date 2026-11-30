import { Effect } from "effect"
import { effortFor, type VariantLike } from "./domain.js"

/** Skill fields this feature applies. */
export const appliedFields = ["effort"] as const

export interface EffortPorts {
  /** The variants of a session's model. */
  readonly variants: (model: {
    readonly providerID: string
    readonly id: string
  }) => Effect.Effect<ReadonlyArray<VariantLike>>
  /** Told once per session, skill and reason when an effort can't be applied. */
  readonly warn: (message: string) => Effect.Effect<void>
}

export interface SkillEffort {
  /** A skill with `effort` was loaded in the session: it applies until the user's next message. */
  readonly activate: (sessionID: string, skillID: string, effort: string | undefined) => void
  readonly clear: (sessionID: string) => void
  /** Puts the active effort's settings into a request's options, when the model offers that effort. */
  readonly apply: (input: {
    readonly sessionID: string
    readonly model: { readonly providerID: string; readonly id: string }
    readonly options: Record<string, unknown>
  }) => Effect.Effect<void>
}

export function createSkillEffort(ports: EffortPorts): SkillEffort {
  const active = new Map<string, { readonly skillID: string; readonly effort: string }>()
  const warned = new Set<string>()
  return {
    activate: (sessionID, skillID, effort) => {
      if (effort !== undefined) active.set(sessionID, { skillID, effort })
    },
    clear: (sessionID) => void active.delete(sessionID),
    apply: Effect.fn("SkillEffort.apply")(function* (input) {
      const current = active.get(input.sessionID)
      if (current === undefined) return
      const result = effortFor(current.effort, yield* ports.variants(input.model))
      if (result.kind === "apply") {
        Object.assign(input.options, result.settings)
        return
      }
      const key = `${input.sessionID}\u0000${current.skillID}\u0000${result.reason}`
      if (warned.has(key)) return
      warned.add(key)
      yield* ports.warn(`Skill "${current.skillID}" asks for effort "${current.effort}", but ${result.reason}.`)
    }),
  }
}
