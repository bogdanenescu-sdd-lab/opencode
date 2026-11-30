import { Effect } from "effect"
import { parseSkill, unappliedFields, type SkillSpec } from "./domain.js"

/**
 * A skill as OpenCode lists it. A `skill://` path has no file on disk, such as a built-in skill, one a plugin added
 * or one from an MCP server; its text is `content`, which is empty while it hasn't been loaded.
 */
export interface ListedSkill {
  readonly id: string
  readonly path: string
  readonly name: string
  readonly description?: string
  readonly content: string
}

export interface CatalogPorts {
  /** Every skill OpenCode has loaded. */
  readonly list: () => Effect.Effect<ReadonlyArray<ListedSkill>, unknown>
  /** A skill file's text, or undefined when it cannot be read. */
  readonly read: (path: string) => Effect.Effect<string | undefined>
  /** Told once about each skill version whose fields can't all be applied, or whose file has problems. */
  readonly warn: (message: string) => Effect.Effect<void>
}

export interface Catalog {
  /** Reads every skill file again. Keeps the last good list when OpenCode can't be asked. */
  readonly refresh: () => Effect.Effect<void>
  readonly get: (id: string) => SkillSpec | undefined
  readonly all: () => ReadonlyArray<SkillSpec>
}

/**
 * The skills OpenCode has loaded, with the fields OpenCode drops. `applied` names the fields this plugin's features
 * apply; any other field a skill sets is reported once, so a skill written for Claude Code doesn't quietly behave
 * differently here.
 */
export function createCatalog(ports: CatalogPorts, applied: ReadonlySet<string>): Catalog {
  const state = { skills: new Map<string, SkillSpec>(), warned: new Set<string>() }

  const refresh = Effect.fn("SkillsCatalog.refresh")(function* () {
    const listed = yield* ports.list().pipe(Effect.option)
    if (listed._tag === "None") return
    const specs = yield* Effect.forEach(listed.value, (skill) => readSkill(skill), { concurrency: 8 })
    state.skills = new Map(specs.flatMap((spec) => (spec === undefined ? [] : [[spec.id, spec] as const])))
    yield* Effect.forEach(state.skills.values(), (spec) => report(spec), { discard: true })
  })

  // A skill without a file has no frontmatter to read, so its name and description come from OpenCode's list.
  const readSkill = (skill: ListedSkill) => {
    if (!skill.path.startsWith("skill://"))
      return ports
        .read(skill.path)
        .pipe(
          Effect.map((text) => (text === undefined ? undefined : parseSkill({ id: skill.id, path: skill.path, text }))),
        )
    if (skill.content.trim() === "") return Effect.succeed(undefined)
    const spec = parseSkill({ id: skill.id, path: skill.path, text: skill.content })
    return Effect.succeed({ ...spec, name: skill.name, description: skill.description ?? spec.description })
  }

  const report = (spec: SkillSpec) => {
    const message = describeProblems(spec, applied)
    // Keyed by what is reported, so an edited skill is reported again only when what's wrong with it changes.
    const key = `${spec.id}\u0000${message}`
    if (message === undefined || state.warned.has(key)) return Effect.void
    state.warned.add(key)
    return ports.warn(message)
  }

  return {
    refresh,
    get: (id) => state.skills.get(id),
    all: () => [...state.skills.values()],
  }
}

/** One line about a skill's problems, or undefined when there are none. */
export function describeProblems(spec: SkillSpec, applied: ReadonlySet<string>) {
  const unapplied = unappliedFields(spec, applied)
  const parts = [...(unapplied.length === 0 ? [] : [`OpenCode does not apply ${unapplied.join(", ")}`]), ...spec.issues]
  return parts.length === 0 ? undefined : `Skill "${spec.id}" (${spec.path}): ${parts.join("; ")}.`
}
