import { Effect } from "effect"

/**
 * The skill files directly in a skills folder: `<name>/SKILL.md` and `<name>.md`. None when the folder doesn't
 * exist. Each pattern is scanned on its own, because Bun's glob scan finds nothing for `{*\/SKILL.md,*.md}`.
 */
export function scanSkillFolder(root: string) {
  return Effect.tryPromise(async () => {
    const scan = (pattern: string) => Array.fromAsync(new Bun.Glob(pattern).scan({ cwd: root, absolute: true }))
    const [folders, files] = await Promise.all([scan("*/SKILL.md"), scan("*.md")])
    return [...folders, ...files].toSorted()
  }).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))
}
