import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { manifestName, Manifest, parseRequest, safeName, sourceKind, usage, type Scope } from "./domain.js"

/** A skill a source has: a folder to copy, or the files of a web skill. */
export type SourceSkill =
  | { readonly name: string; readonly folder: string }
  | { readonly name: string; readonly files: ReadonlyMap<string, Uint8Array> }

export interface InstallPorts {
  readonly isFolder: (target: string) => Effect.Effect<boolean>
  /** The skills in a folder: the folder itself when it holds `SKILL.md`, else the skill folders inside it. */
  readonly fromFolder: (folder: string) => Effect.Effect<ReadonlyArray<SourceSkill>, unknown>
  /** Clones a repository for the time `use` runs, then removes the copy. */
  readonly withClone: <A, E>(url: string, use: (folder: string) => Effect.Effect<A, E>) => Effect.Effect<A, E | unknown>
  readonly fromIndex: (url: string) => Effect.Effect<ReadonlyArray<SourceSkill>, unknown>
  /** Puts a skill at `target`, replacing what is there all at once. */
  readonly place: (target: string, skill: SourceSkill) => Effect.Effect<void, unknown>
  readonly exists: (target: string) => Effect.Effect<boolean>
  readonly remove: (target: string) => Effect.Effect<void, unknown>
  readonly readText: (file: string) => Effect.Effect<string | undefined>
  readonly writeText: (file: string, text: string) => Effect.Effect<void, unknown>
  readonly now: () => string
}

export interface InstallFolders {
  /** `.opencode/skills` in the project. */
  readonly project: string
  /** `skills` in the user's OpenCode config folder. */
  readonly user: string
  /** Where relative folder sources are read from. */
  readonly cwd: string
}

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(Manifest))

/** Runs `/skill ...` and returns what to tell the user. It never fails; a failure is part of the reply. */
export function createInstaller(ports: InstallPorts, folders: InstallFolders) {
  const manifestOf = (scope: Scope) =>
    ports.readText(path.join(folders[scope], manifestName)).pipe(
      Effect.map((text) => {
        const decoded = text === undefined ? Option.none() : decodeManifest(text)
        return Option.isSome(decoded) ? { skills: { ...decoded.value.skills } } : { skills: {} }
      }),
    )
  const saveManifest = (scope: Scope, manifest: Manifest) =>
    ports.writeText(path.join(folders[scope], manifestName), `${JSON.stringify(manifest, null, 2)}\n`)

  /** Gives `use` the skills a source has, while they can still be read: a clone is removed only afterwards. */
  const withSource = <A>(
    source: string,
    use: (found: { readonly stored: string; readonly skills: ReadonlyArray<SourceSkill> }) => Effect.Effect<A, unknown>,
  ) =>
    Effect.gen(function* () {
      const local = path.resolve(folders.cwd, source)
      const kind = sourceKind(source, yield* ports.isFolder(local))
      if (kind === "folder") return yield* use({ stored: local, skills: yield* ports.fromFolder(local) })
      if (kind === "index") return yield* use({ stored: source, skills: yield* ports.fromIndex(source) })
      // A source starting with "-" would be read by git as an option.
      if (source.startsWith("-")) return yield* Effect.fail(`"${source}" is not a repository`)
      return yield* ports.withClone(source, (folder) =>
        ports.fromFolder(folder).pipe(Effect.flatMap((skills) => use({ stored: source, skills }))),
      )
    })

  const install = (source: string, scope: Scope, only?: string) =>
    withSource(source, (found) =>
      Effect.gen(function* () {
        const wanted = found.skills.filter((skill) => only === undefined || skill.name === only)
        if (wanted.length === 0)
          return only === undefined ? `No skills found in ${source}.` : `No skill named "${only}" in ${source}.`
        const manifest = yield* manifestOf(scope)
        const lines: string[] = []
        for (const skill of wanted) {
          const target = path.join(folders[scope], skill.name)
          if (!safeName(skill.name)) {
            lines.push(`- ${skill.name}: skipped, not a safe folder name`)
            continue
          }
          if (manifest.skills[skill.name] === undefined && (yield* ports.exists(target))) {
            lines.push(`- ${skill.name}: skipped, ${target} already exists and wasn't installed by /skill`)
            continue
          }
          yield* ports.place(target, skill)
          manifest.skills[skill.name] = { source: found.stored, installedAt: ports.now() }
          lines.push(`- ${skill.name}: installed in ${target}`)
        }
        yield* saveManifest(scope, manifest)
        return [`Skills from ${source} (${scope}):`, ...lines].join("\n")
      }),
    )

  const list = Effect.fn("SkillInstaller.list")(function* () {
    const rows = (yield* Effect.forEach(["project", "user"] as const, (scope) =>
      manifestOf(scope).pipe(
        Effect.map((manifest) =>
          Object.entries(manifest.skills).map(
            ([name, entry]) => `- ${name} (${scope}) from ${entry.source}, installed ${entry.installedAt}`,
          ),
        ),
      ),
    )).flat()
    return rows.length === 0 ? "No skills were installed with /skill." : ["Installed with /skill:", ...rows].join("\n")
  })

  const update = Effect.fn("SkillInstaller.update")(function* (name?: string) {
    const entries = (yield* Effect.forEach(["project", "user"] as const, (scope) =>
      manifestOf(scope).pipe(
        Effect.map((manifest) =>
          Object.entries(manifest.skills).map(([skill, entry]) => ({ scope, skill, source: entry.source })),
        ),
      ),
    ))
      .flat()
      .filter((entry) => name === undefined || entry.skill === name)
    if (entries.length === 0)
      return name === undefined ? "No skills were installed with /skill." : `"${name}" wasn't installed with /skill.`
    const replies = yield* Effect.forEach(entries, (entry) =>
      install(entry.source, entry.scope, entry.skill).pipe(Effect.catch((error) => Effect.succeed(failure(error)))),
    )
    return replies.join("\n\n")
  })

  const remove = Effect.fn("SkillInstaller.remove")(function* (name: string, only?: Scope) {
    const scopes = only === undefined ? (["project", "user"] as const) : [only]
    const removed: string[] = []
    for (const scope of scopes) {
      const manifest = yield* manifestOf(scope)
      if (manifest.skills[name] === undefined) continue
      yield* ports.remove(path.join(folders[scope], name))
      delete manifest.skills[name]
      yield* saveManifest(scope, manifest)
      removed.push(scope)
    }
    return removed.length === 0
      ? `"${name}" wasn't installed with /skill, so it was left alone.`
      : `Removed ${name} (${removed.join(", ")}).`
  })

  const installed = Effect.fn("SkillInstaller.installed")(function* () {
    return (yield* Effect.forEach(["project", "user"] as const, (scope) =>
      manifestOf(scope).pipe(
        Effect.map((manifest) => Object.entries(manifest.skills).map(([name, entry]) => ({ name, scope, ...entry }))),
      ),
    )).flat()
  })

  const run = (text: string) => {
    const request = parseRequest(text)
    const action: Effect.Effect<string, unknown> =
      request.action === "install"
        ? install(request.source, request.scope, request.only)
        : request.action === "list"
          ? list()
          : request.action === "update"
            ? update(request.name)
            : request.action === "remove"
              ? remove(request.name, request.scope)
              : Effect.succeed([request.problem, usage].filter((line) => line !== undefined).join("\n"))
    return action.pipe(
      Effect.catch((error) => Effect.succeed(failure(error))),
      Effect.map((reply) => ({ summary: replySummary(request.action, reply), text: reply })),
    )
  }

  return {
    /** Runs `/skill ...` and returns the reply and a one-line summary of it. Never fails. */
    run,
    /** The skills `/skill` installed, in both scopes. */
    installed,
  }
}

/**
 * One line saying what a reply says, for places that show only a label, such as the terminal UI's transcript:
 * "installed deploy, lint", "2 installed", "removed deploy (project)", or the failure.
 */
export function replySummary(action: string, reply: string) {
  const first = reply.split("\n")[0] ?? ""
  if (reply.startsWith("/skill failed")) return first
  const installed = [...reply.matchAll(/^- (\S+): installed in /gm)].map((match) => match[1])
  if (action === "install" || action === "update")
    return installed.length === 0 ? first : `${action === "install" ? "installed" : "updated"} ${installed.join(", ")}`
  if (action === "list") {
    const count = (reply.match(/^- /gm) ?? []).length
    return count === 0 ? "none installed" : `${count} installed`
  }
  if (action === "remove") return first
  return "how to use it"
}

/** The reason for a failure, from the error a wrapper such as `Effect.tryPromise` holds when there is one. */
const failure = (error: unknown): string => {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
  return `/skill failed: ${cause instanceof Error ? cause.message : String(cause)}`
}
