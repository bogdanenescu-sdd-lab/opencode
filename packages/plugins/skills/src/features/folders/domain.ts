// Where skills live besides the folders OpenCode already reads: skill folders inside subfolders of the project, which
// Claude Code loads once a file there is used, and a company-managed folder whose skills win over everyone else's.
import path from "node:path"

/** The skill folder names a subfolder may hold, as in OpenCode and Claude Code. */
const skillFolders = [".claude/skills", ".agents/skills", ".opencode/skills"]

export interface NestedRoot {
  /** A folder that may hold skills, such as `<project>/apps/web/.claude/skills`. */
  readonly root: string
  /** The subfolder's path from the project, such as `apps/web`, used to name its skills. */
  readonly prefix: string
}

/**
 * The skill folders that may apply to a file: those in each folder from the file's own up to, but not including, the
 * project folder, whose skill folders OpenCode reads itself. A file outside the project has none.
 */
export function nestedRootsFor(file: string, project: string): ReadonlyArray<NestedRoot> {
  const absolute = path.resolve(project, file)
  const relative = path.relative(project, path.dirname(absolute))
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return []
  const parts = relative.split(path.sep)
  return parts.flatMap((_, index) => {
    const prefix = parts.slice(0, parts.length - index).join("/")
    return skillFolders.map((folder) => ({ root: path.join(project, prefix, folder), prefix }))
  })
}

/** A nested skill's ID: `apps/web:deploy`, like Claude Code's `/apps/web:deploy`. */
export const nestedID = (prefix: string, id: string) => `${prefix}:${id}`

/** The skill ID for a `SKILL.md` found under a skills folder: its folder's name, or the file's name for `name.md`. */
export function skillIDFor(root: string, file: string) {
  return path.dirname(file) === root && path.basename(file) !== "SKILL.md"
    ? path.basename(file, ".md")
    : path.basename(path.dirname(file))
}

/** Claude Code's company-managed skill folders, by platform. */
export function defaultManagedFolders(platform: NodeJS.Platform) {
  if (platform === "linux") return ["/etc/claude-code/.claude/skills"]
  if (platform === "darwin") return ["/Library/Application Support/ClaudeCode/.claude/skills"]
  if (platform === "win32") return ["C:\\Program Files\\ClaudeCode\\.claude\\skills"]
  return []
}

/** Whether a file matches any of a skill's `paths` patterns, which are relative to the project. */
export function matchesPaths(patterns: ReadonlyArray<string>, file: string, project: string) {
  const relative = path.relative(project, path.resolve(project, file)).split(path.sep).join("/")
  if (relative.startsWith("..")) return false
  return patterns.some((pattern) => new Bun.Glob(pattern).match(relative))
}
