// `/skills install|list|update|remove`: puts skills from a git repository, a web skill index or a folder into a
// folder OpenCode already reads, and keeps track of what it put there.
import { Schema } from "effect"

export type Scope = "project" | "user"

export type Request =
  | { readonly action: "install"; readonly source: string; readonly scope: Scope; readonly only?: string }
  | { readonly action: "list" }
  | { readonly action: "update"; readonly name?: string }
  | { readonly action: "remove"; readonly name: string; readonly scope?: Scope }
  | { readonly action: "help"; readonly problem?: string }

export const usage = [
  "/skills doctor",
  "/skills install <git URL | index URL | folder> [--user] [--skill <name>]",
  "/skills list",
  "/skills update [name]",
  "/skills remove <name> [--user]",
].join("\n")

/** Reads what was typed after `/skills`. */
export function parseRequest(text: string): Request {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "")
  const flag = (name: string) => words.includes(name)
  const value = (name: string) => {
    const index = words.indexOf(name)
    return index === -1 ? undefined : words[index + 1]
  }
  const rest = words.slice(1).filter((word, index, all) => !word.startsWith("--") && all[index - 1] !== "--skill")
  const scope: Scope = flag("--user") ? "user" : "project"
  switch (words[0]) {
    case "install": {
      if (rest[0] === undefined) return { action: "help", problem: "Say what to install." }
      const only = value("--skill")
      return { action: "install", source: rest[0], scope, ...(only === undefined ? {} : { only }) }
    }
    case "list":
      return { action: "list" }
    case "update":
      return { action: "update", ...(rest[0] === undefined ? {} : { name: rest[0] }) }
    case "remove":
      if (rest[0] === undefined) return { action: "help", problem: "Say which skill to remove." }
      return { action: "remove", name: rest[0], ...(flag("--user") ? { scope: "user" as const } : {}) }
    case undefined:
      return { action: "help" }
    default:
      return { action: "help", problem: `Unknown action "${words[0]}".` }
  }
}

export type SourceKind = "folder" | "index" | "git"

/**
 * What a source is: a folder on this machine, a web skill index (`index.json` or a URL ending in `/`), or a git
 * repository (anything else that looks like a URL, `git@...`, or a URL ending in `.git`).
 */
export function sourceKind(source: string, isFolder: boolean): SourceKind {
  if (isFolder) return "folder"
  if (
    /^https?:\/\//.test(source) &&
    !source.endsWith(".git") &&
    (source.endsWith("/index.json") || source.endsWith("/"))
  )
    return "index"
  return "git"
}

const Entry = Schema.Struct({
  source: Schema.String,
  installedAt: Schema.String,
})
export const Manifest = Schema.Struct({ skills: Schema.Record(Schema.String, Entry) })
export type Manifest = typeof Manifest.Type

/** The file in a skills folder that records the skills `/skills` installed there. */
export const manifestName = ".skills-installed.json"

/** A skill name that is safe as a folder name. */
export const safeName = (name: string) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)
