import { Skill, type Plugin } from "@opencode/plugin/effect"
import { Schema } from "effect"
import type { RedSkill } from "./catalog.js"

type SkillEditor = Parameters<Parameters<Plugin.Context["skill"]["transform"]>[0]>[0]

const toInfo = Schema.decodeUnknownSync(Skill.Info)

export interface Selection {
  /** Skill IDs to leave out. Leaving out a split skill leaves out its parts too. */
  readonly exclude: ReadonlySet<string>
  /** When set, only skills in these categories. */
  readonly categories?: ReadonlySet<string>
}

/**
 * Adds the selected skills, leaving out any ID already taken. Skills from config folders are added after plugins, so
 * a skill with the same ID in `.opencode/skills`, `.claude/skills` or `.agents/skills` replaces this plugin's.
 */
export function registerSkills(editor: SkillEditor, skills: ReadonlyArray<RedSkill>, selection: Selection) {
  for (const skill of selectSkills(skills, selection)) {
    if (editor.get(skill.id) !== undefined) continue
    editor.add(
      toInfo({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        ...(skill.autoinvoke ? {} : { autoinvoke: false }),
        path: `skill://${skill.id}/SKILL.md`,
        content: skill.content,
      }),
    )
  }
}

export function selectSkills(skills: ReadonlyArray<RedSkill>, selection: Selection) {
  return skills.filter(
    (skill) =>
      !selection.exclude.has(skill.id) &&
      !selection.exclude.has(parentOf(skill.id)) &&
      (selection.categories === undefined || selection.categories.has(skill.category)),
  )
}

/** `offensive-windows-boundaries-part-3` belongs to `offensive-windows-boundaries`. */
export function parentOf(id: string) {
  return id.replace(/-part-\d+$/, "")
}
