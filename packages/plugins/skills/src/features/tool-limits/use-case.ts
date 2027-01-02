import type { SkillSpec } from "../catalog/domain.js"
import { covers, isKnownTool, parseToolRules, toolsCoveredEntirely, type ToolRule } from "./domain.js"

/** Skill fields this feature applies. */
export const appliedFields = ["allowed-tools", "disallowed-tools"] as const

/** What OpenCode's permission check is deciding, and what it decided so far. */
export interface Evaluation {
  readonly sessionID: string
  readonly action: string
  readonly resources: ReadonlyArray<string>
  effect: "allow" | "deny" | "ask"
  message?: string
}

export interface ToolLimits {
  /** A skill was loaded in the session: its rules apply until the user's next message. */
  readonly activate: (sessionID: string, skillID: string) => void
  /** The user sent a new message: rules from earlier skills no longer apply. */
  readonly clear: (sessionID: string) => void
  /**
   * Applies the active skills' rules to a permission check. A `disallowed-tools` rule denies. An `allowed-tools` rule
   * only turns an `ask` into `allow`, the way Claude Code pre-approves tools, and never overrides a `deny`.
   */
  readonly evaluate: (evaluation: Evaluation) => void
  /** Names of the model's tools that the active skills disallow entirely, to take out of its tool list. */
  readonly hiddenTools: (sessionID: string) => ReadonlyArray<string>
  /** Rules a skill has that this plugin can't map, to report. */
  readonly unknownRules: (skill: SkillSpec) => ReadonlyArray<string>
}

export function createToolLimits(skillOf: (id: string) => SkillSpec | undefined): ToolLimits {
  const active = new Map<string, Set<string>>()
  const rulesOf = (sessionID: string) =>
    [...(active.get(sessionID) ?? [])].flatMap((id) => {
      const skill = skillOf(id)
      if (skill === undefined) return []
      return [
        {
          id,
          allowed: skill.allowedTools.flatMap(parseToolRules),
          disallowed: skill.disallowedTools.flatMap(parseToolRules),
        },
      ]
    })

  return {
    activate: (sessionID, skillID) => {
      const skill = skillOf(skillID)
      if (skill === undefined || (skill.allowedTools.length === 0 && skill.disallowedTools.length === 0)) return
      active.set(sessionID, new Set([...(active.get(sessionID) ?? []), skillID]))
    },
    clear: (sessionID) => void active.delete(sessionID),
    evaluate: (evaluation) => {
      const rules = rulesOf(evaluation.sessionID)
      if (rules.length === 0) return
      const covered = (list: ReadonlyArray<ToolRule>, resource: string) =>
        list.some((rule) => covers(rule, evaluation.action, resource))
      const denying = rules.find((skill) =>
        evaluation.resources.some((resource) => covered(skill.disallowed, resource)),
      )
      if (denying !== undefined) {
        evaluation.effect = "deny"
        evaluation.message = `The "${denying.id}" skill does not allow this (${evaluation.action}).`
        return
      }
      if (evaluation.effect !== "ask" || evaluation.resources.length === 0) return
      const allowed = rules.flatMap((skill) => skill.allowed)
      if (evaluation.resources.every((resource) => covered(allowed, resource))) evaluation.effect = "allow"
    },
    hiddenTools: (sessionID) => [
      ...new Set(rulesOf(sessionID).flatMap((skill) => toolsCoveredEntirely(skill.disallowed))),
    ],
    unknownRules: (skill) => [...skill.allowedTools, ...skill.disallowedTools].filter((rule) => !isKnownTool(rule)),
  }
}
