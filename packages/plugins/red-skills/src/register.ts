import { Skill, type Plugin } from "@opencode/plugin/effect"
import { Schema } from "effect"
import type { RedSkill } from "./catalog.js"

type SkillEditor = Parameters<Parameters<Plugin.Context["skill"]["transform"]>[0]>[0]

const toInfo = Schema.decodeUnknownSync(Skill.Info)

export interface Selection {
  /** Commands to leave out. Leaving out a course leaves out its sections too. */
  readonly exclude: ReadonlySet<string>
  /** When set, only skills in these areas (and the `/red` overview). */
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
      (selection.categories === undefined || selection.categories.has(skill.category) || skill.category === "overview"),
  )
}

/** `red:win:mitigations:stack:cookies` belongs to the course `red:win:mitigations`. */
export function parentOf(id: string) {
  return id.split(":").slice(0, 3).join(":")
}
