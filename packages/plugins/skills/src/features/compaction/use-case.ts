import { keptSkillsPrompt, skillsToKeep, type KeepOptions, type UsedSkill } from "./domain.js"

export interface SkillMemory {
  /** Remembers the text a session's model was given for a skill. */
  readonly remember: (sessionID: string, skill: Omit<UsedSkill, "at">) => void
  /**
   * The text to add to the system prompt so skills lost to a summary are followed again, or undefined when none
   * are missing. `conversation` is read only when the session has used a skill.
   */
  readonly reminder: (sessionID: string, conversation: () => string) => string | undefined
}

/** Kept in memory per session, so skills used before OpenCode restarted are not attached again. */
export function createSkillMemory(options: KeepOptions, now: () => number = Date.now): SkillMemory {
  const sessions = new Map<string, Map<string, UsedSkill>>()
  return {
    remember: (sessionID, skill) => {
      const used = sessions.get(sessionID) ?? new Map<string, UsedSkill>()
      used.set(skill.id, { ...skill, at: now() })
      sessions.set(sessionID, used)
    },
    reminder: (sessionID, conversation) => {
      const used = sessions.get(sessionID)
      if (used === undefined || used.size === 0) return undefined
      const kept = skillsToKeep([...used.values()], conversation(), options)
      return kept.length === 0 ? undefined : keptSkillsPrompt(kept)
    },
  }
}
