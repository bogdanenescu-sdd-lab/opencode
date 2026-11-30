// Reads a web skill index: the `index.json` format OpenCode's own `skills` URLs use, plus an optional sha256 for each
// file, so a skill whose files were changed on the way can be refused.
import { Result, Schema } from "effect"

const FileEntry = Schema.Union([
  Schema.String,
  Schema.Struct({ path: Schema.String, sha256: Schema.optionalKey(Schema.String) }),
])
const IndexSkill = Schema.Struct({
  name: Schema.String,
  version: Schema.optionalKey(Schema.String),
  files: Schema.Array(FileEntry),
  /** A digest per file path, for indexes that list files as plain strings. */
  sha256: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})
const Index = Schema.Struct({ skills: Schema.Array(IndexSkill) })

export interface RemoteFile {
  /** Relative to the skill's folder. */
  readonly path: string
  readonly url: string
  /** Lower-case hex, when the index gives one. */
  readonly sha256?: string
}

export interface RemoteSkill {
  readonly name: string
  readonly version?: string
  readonly files: ReadonlyArray<RemoteFile>
}

export type IndexResult =
  | { readonly ok: true; readonly skills: ReadonlyArray<RemoteSkill>; readonly skipped: ReadonlyArray<string> }
  | { readonly ok: false; readonly error: string }

/**
 * The skills an index lists, with each file's address. A skill is left out, and named in `skipped`, when its name or
 * any file path could leave its folder, a file is on another site, a digest isn't sha256 hex, or it has no
 * `SKILL.md` or `<name>.md`.
 */
export function readIndex(json: unknown, base: string, limits: { readonly maxFiles: number }): IndexResult {
  const decoded = Schema.decodeUnknownResult(Index)(json)
  if (Result.isFailure(decoded)) return { ok: false, error: `not a skill index: ${decoded.failure.message}` }
  const root = new URL(base.endsWith("/") ? base : `${base}/`)
  const read = decoded.success.skills.map((skill): { readonly skill: RemoteSkill } | { readonly skipped: string } => {
    if (!safeSegment(skill.name)) return { skipped: skill.name }
    const folder = new URL(`${encodeURIComponent(skill.name)}/`, root)
    const files = skill.files.map((entry) => {
      const file = typeof entry === "string" ? { path: entry } : entry
      const sha256 = (typeof entry === "string" ? undefined : entry.sha256) ?? skill.sha256?.[file.path]
      if (!safePath(file.path)) return undefined
      const url = new URL(file.path, folder)
      if (url.origin !== root.origin) return undefined
      if (sha256 !== undefined && !/^[0-9a-f]{64}$/i.test(sha256)) return undefined
      return { path: file.path, url: url.href, ...(sha256 === undefined ? {} : { sha256: sha256.toLowerCase() }) }
    })
    const valid = files.filter((file): file is RemoteFile => file !== undefined)
    const hasManifest = valid.some((file) => file.path === "SKILL.md" || file.path === `${skill.name}.md`)
    if (valid.length !== files.length || !hasManifest || valid.length > limits.maxFiles) return { skipped: skill.name }
    return {
      skill: { name: skill.name, ...(skill.version === undefined ? {} : { version: skill.version }), files: valid },
    }
  })
  return {
    ok: true,
    skills: read.flatMap((item) => ("skill" in item ? [item.skill] : [])),
    skipped: read.flatMap((item) => ("skipped" in item ? [item.skipped] : [])),
  }
}

/** Lower-case hex sha256 of some bytes. */
export function sha256Hex(bytes: Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
}

function safeSegment(value: string) {
  return value !== "" && value !== "." && value !== ".." && !/[/\\\0]/.test(value)
}

/** A relative path that stays inside the skill's folder and is not a URL of its own. */
export function safePath(value: string) {
  if (value === "" || /[\\\0?#]/.test(value) || value.startsWith("/") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value))
    return false
  return value.split("/").every((segment) => {
    try {
      return safeSegment(decodeURIComponent(segment))
    } catch {
      return false
    }
  })
}
