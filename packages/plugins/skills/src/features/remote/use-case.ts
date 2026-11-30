import { Effect, Option, Schema } from "effect"
import { parseSkill } from "../catalog/domain.js"
import type { FoundSkill } from "../folders/use-case.js"
import { readIndex, sha256Hex, type RemoteFile, type RemoteSkill } from "./domain.js"

export interface Fetched {
  /** 200 with a body, or 304 when the `etag` sent still matches. */
  readonly status: number
  readonly etag?: string
  readonly body: Uint8Array
}

export interface RemotePorts {
  /** A GET, conditional when `etag` is given. Fails on network errors and on statuses other than 200 and 304. */
  readonly fetch: (url: string, etag?: string) => Effect.Effect<Fetched, unknown>
  /** Replaces a skill's files on disk all at once, and returns the folder they are in. */
  readonly store: (
    source: string,
    name: string,
    files: ReadonlyMap<string, Uint8Array>,
  ) => Effect.Effect<string, unknown>
  readonly warn: (message: string) => Effect.Effect<void>
}

export interface RemoteOptions {
  readonly sources: ReadonlyArray<string>
  readonly maxFiles: number
  readonly maxFileBytes: number
}

type Kept = {
  readonly version?: string
  readonly files: ReadonlyMap<string, { readonly etag?: string; readonly bytes: Uint8Array }>
  readonly found: FoundSkill
}
type Source = { indexEtag?: string; listed: ReadonlyArray<RemoteSkill>; skills: Map<string, Kept> }

export interface RemoteSkills {
  /** Checks every source for changes. True when a skill was added, changed or removed. Never fails. */
  readonly refresh: () => Effect.Effect<boolean>
  readonly found: () => ReadonlyArray<FoundSkill>
}

/**
 * Skills from web indexes, kept fresh. Unchanged files are not downloaded again (ETags), a skill without a `version`
 * is still updated when its files change, and a skill whose files don't match their sha256, are too large, or can't
 * all be downloaded keeps its last good copy (or isn't added) and is reported.
 */
export function createRemoteSkills(ports: RemotePorts, options: RemoteOptions): RemoteSkills {
  const sources = new Map<string, Source>(options.sources.map((url) => [url, { listed: [], skills: new Map() }]))

  const download = (skill: RemoteSkill, kept: Kept | undefined) =>
    Effect.forEach(skill.files, (file: RemoteFile) => {
      // A new version is fetched in full; otherwise only what changed comes back.
      const previous = kept?.version === skill.version ? kept?.files.get(file.path) : undefined
      return ports.fetch(file.url, previous?.etag).pipe(
        Effect.flatMap((response) => {
          const bytes = response.status === 304 && previous !== undefined ? previous.bytes : response.body
          if (bytes.byteLength > options.maxFileBytes)
            return Effect.fail(`${file.path} is larger than ${options.maxFileBytes} bytes`)
          if (file.sha256 !== undefined && sha256Hex(bytes) !== file.sha256)
            return Effect.fail(`${file.path} does not match its sha256`)
          return Effect.succeed([file.path, { etag: response.etag ?? previous?.etag, bytes }] as const)
        }),
      )
    }).pipe(Effect.map((entries) => new Map(entries)))

  const refreshSkill = (source: string, state: Source, skill: RemoteSkill) =>
    Effect.gen(function* () {
      const kept = state.skills.get(skill.name)
      const files = yield* download(skill, kept)
      const same =
        kept !== undefined &&
        kept.files.size === files.size &&
        [...files].every(([file, value]) => equalBytes(kept.files.get(file)?.bytes, value.bytes))
      if (same) return false
      const folder = yield* ports.store(
        source,
        skill.name,
        new Map([...files].map(([file, value]) => [file, value.bytes])),
      )
      const manifest = files.has("SKILL.md") ? "SKILL.md" : `${skill.name}.md`
      const path = `${folder}/${manifest}`
      const spec = parseSkill({ id: skill.name, path, text: new TextDecoder().decode(files.get(manifest)?.bytes) })
      state.skills.set(skill.name, {
        ...(skill.version === undefined ? {} : { version: skill.version }),
        files,
        found: {
          id: skill.name,
          name: spec.name,
          ...(spec.description === undefined ? {} : { description: spec.description }),
          ...(spec.disableModelInvocation ? { autoinvoke: false } : {}),
          path,
          content: spec.body,
          spec,
        },
      })
      return true
    }).pipe(
      Effect.catch((error) =>
        ports
          .warn(
            `Web skill "${skill.name}" from ${source} was not updated: ${error instanceof Error ? error.message : String(error)}${state.skills.has(skill.name) ? "; keeping the last good copy." : "."}`,
          )
          .pipe(Effect.as(false)),
      ),
    )

  const refreshSource = (source: string, state: Source) =>
    Effect.gen(function* () {
      const index = yield* ports.fetch(
        new URL("index.json", source.endsWith("/") ? source : `${source}/`).href,
        state.indexEtag,
      )
      if (index.status !== 304) {
        const json = decodeJson(new TextDecoder().decode(index.body))
        if (Option.isNone(json)) return yield* Effect.fail("index.json is not valid JSON")
        const read = readIndex(json.value, source, options)
        if (!read.ok) return yield* Effect.fail(read.error)
        if (read.skipped.length > 0)
          yield* ports.warn(`Web skills ${read.skipped.join(", ")} from ${source} were skipped: unsafe or incomplete.`)
        state.listed = read.skills
        state.indexEtag = index.etag
      }
      const changed = yield* Effect.forEach(state.listed, (skill) => refreshSkill(source, state, skill))
      const names = new Set(state.listed.map((skill) => skill.name))
      const removed = [...state.skills.keys()].filter((name) => !names.has(name))
      for (const name of removed) state.skills.delete(name)
      return changed.some(Boolean) || removed.length > 0
    }).pipe(
      Effect.catch((error) =>
        ports
          .warn(
            `Web skills from ${source} could not be checked: ${error instanceof Error ? error.message : String(error)}`,
          )
          .pipe(Effect.as(false)),
      ),
    )

  return {
    refresh: () =>
      Effect.forEach([...sources], ([source, state]) => refreshSource(source, state)).pipe(
        Effect.map((changed) => changed.some(Boolean)),
      ),
    found: () => [...sources.values()].flatMap((state) => [...state.skills.values()].map((kept) => kept.found)),
  }
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

function equalBytes(a: Uint8Array | undefined, b: Uint8Array) {
  return a !== undefined && a.byteLength === b.byteLength && a.every((value, index) => value === b[index])
}
