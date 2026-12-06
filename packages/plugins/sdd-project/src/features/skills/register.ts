// The format skills: how the project tool's documents are written (skills/*/SKILL.md, shipped with the plugin). They
// are added through the plugin's skill API, so nothing is copied into the project or the user's folders.

import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { type Plugin, Skill } from "@opencode/plugin/effect"

export const SKILLS_DIR = path.join(import.meta.dir, "..", "..", "..", "skills")

/** The skills under `folder`, each `<id>/SKILL.md` with `name` and `description` in its front matter. */
export function loadSkills(folder = SKILLS_DIR) {
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const file = path.join(folder, entry.name, "SKILL.md")
      const text = readFileSync(file, "utf8")
      const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text)
      const meta = (match ? Bun.YAML.parse(match[1] ?? "") : {}) as Record<string, unknown>
      return Skill.Info.make({
        id: Skill.ID.make(entry.name),
        name: Skill.Name.make(String(meta.name ?? entry.name)),
        description: String(meta.description ?? ""),
        autoinvoke: true,
        path: Skill.Info.fields.path.make(file),
        content: (match?.[2] ?? text).trim(),
      })
    })
    .sort((a, b) => a.id.localeCompare(b.id))
}

export function registerSkills(skill: Plugin.Context["skill"], skills = loadSkills()) {
  return skill.transform((editor) => {
    // A skill of the same id that the person installed wins.
    for (const item of skills) if (!editor.get(item.id)) editor.add(item)
  })
}
