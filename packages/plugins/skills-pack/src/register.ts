import { Skill, type Plugin } from "@opencode/plugin/effect"
import { Schema } from "effect"
import type { PackSkill } from "./catalog.js"

type SkillEditor = Parameters<Parameters<Plugin.Context["skill"]["transform"]>[0]>[0]

const toInfo = Schema.decodeUnknownSync(Skill.Info)

/**
 * Adds the pack's skills, leaving out excluded ones and any ID already taken. Skills from config folders are added
 * after plugins, so a skill with the same ID in `.opencode/skills`, `.claude/skills` or `.agents/skills` replaces the
 * pack's.
 */
export function registerSkills(editor: SkillEditor, skills: ReadonlyArray<PackSkill>, exclude: ReadonlySet<string>) {
  for (const skill of skills) {
    if (exclude.has(skill.id) || editor.get(skill.id) !== undefined) continue
    editor.add(
      toInfo({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        path: `skill://${skill.id}/SKILL.md`,
        content: skill.content,
      }),
    )
  }
}
