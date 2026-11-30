// After a conversation is summarized, the skills used earlier in it are no longer in what the model sees. Claude Code
// attaches them again, up to about 5,000 tokens each and 25,000 in all; this does the same in characters.

export interface UsedSkill {
  readonly id: string
  readonly name: string
  /** The skill's text as the model was given it, with arguments and command output filled in. */
  readonly text: string
  /** When it was last used, to keep the most recent ones when not all fit. */
  readonly at: number
}

export interface KeepOptions {
  readonly maxCharsPerSkill: number
  readonly maxCharsTotal: number
}

/** The marker OpenCode and this plugin put at the start of a skill's text in the conversation. */
export const skillMarker = (name: string) => `<skill_content name="${name}">`

/**
 * The skills to attach again: those whose text is no longer anywhere in the conversation, most recent first, each
 * cut to its limit, until the total is reached. `conversation` is the conversation's text in any form that keeps
 * the marker, such as its JSON.
 */
export function skillsToKeep(used: ReadonlyArray<UsedSkill>, conversation: string, options: KeepOptions) {
  const missing = used
    .filter((skill) => !conversation.includes(skillMarker(skill.name)) && !conversation.includes(escaped(skill.name)))
    .toSorted((a, b) => b.at - a.at)
  return missing.reduce(
    (state, skill) => {
      const room = options.maxCharsTotal - state.total
      if (room <= 0) return state
      const text = cut(skill.text, Math.min(options.maxCharsPerSkill, room))
      return { total: state.total + text.length, kept: [...state.kept, { ...skill, text }] }
    },
    { total: 0, kept: [] as UsedSkill[] },
  ).kept
}

/** The system prompt text that attaches skills again. */
export function keptSkillsPrompt(skills: ReadonlyArray<UsedSkill>) {
  return [
    "These skills were used earlier in this session. The conversation has since been summarized, so their instructions are repeated here. Keep following them where they still apply.",
    ...skills.map((skill) => skill.text.trim()),
  ].join("\n\n")
}

// In JSON the marker's quotes are escaped.
const escaped = (name: string) => JSON.stringify(skillMarker(name)).slice(1, -1)

function cut(text: string, max: number) {
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 40)).trimEnd()}\n… [the rest of this skill was left out]`
}
