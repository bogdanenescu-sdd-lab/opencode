import { Effect } from "effect"
import { parseSkill, type SkillSpec } from "../catalog/domain.js"
import { matchesPaths, nestedID, nestedRootsFor, skillIDFor } from "./domain.js"

/** Skill fields this feature applies. */
export const appliedFields = ["paths"] as const

export interface FolderPorts {
  /** The skill files directly in a skills folder: `<name>/SKILL.md` and `<name>.md`. None when it doesn't exist. */
  readonly scan: (root: string) => Effect.Effect<ReadonlyArray<string>>
  readonly read: (file: string) => Effect.Effect<string | undefined>
}

/** A skill this feature adds to OpenCode, in the shape OpenCode's skill list takes. */
export interface FoundSkill {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly autoinvoke?: boolean
  readonly path: string
  readonly content: string
  readonly spec: SkillSpec
}

export interface FolderSkills {
  /** Reads the company-managed folders. */
  readonly loadManaged: () => Effect.Effect<void>
  /**
   * Notes that a session used a file, and reads the skill folders of the subfolders it is in, once each. True when
   * new skills were found, so OpenCode's skill list should be rebuilt.
   */
  readonly touch: (sessionID: string, file: string) => Effect.Effect<boolean>
  /** Every skill this feature adds: nested ones, then managed ones. */
  readonly found: () => ReadonlyArray<FoundSkill>
  /** The managed skill with this ID, which wins over any other skill with the same ID. */
  readonly managed: (id: string) => SkillSpec | undefined
  /** Whether a skill with `paths` applies yet in a session: one of its patterns matches a file the session used. */
  readonly pathsActive: (sessionID: string, patterns: ReadonlyArray<string>) => boolean
}

export function createFolderSkills(
  ports: FolderPorts,
  options: { readonly project: string; readonly managedFolders: ReadonlyArray<string> },
): FolderSkills {
  const state = {
    scanned: new Set<string>(),
    nested: new Map<string, FoundSkill>(),
    managed: new Map<string, FoundSkill>(),
    files: new Map<string, Set<string>>(),
  }

  const read = (root: string, prefix?: string) =>
    ports.scan(root).pipe(
      Effect.flatMap((files) =>
        Effect.forEach(files, (file) =>
          ports.read(file).pipe(
            Effect.map((text): FoundSkill | undefined => {
              if (text === undefined) return undefined
              const local = skillIDFor(root, file)
              const id = prefix === undefined ? local : nestedID(prefix, local)
              const spec = parseSkill({ id, path: file, text })
              return {
                id,
                name: spec.name === local ? id : spec.name,
                ...(spec.description === undefined ? {} : { description: spec.description }),
                ...(spec.disableModelInvocation ? { autoinvoke: false } : {}),
                path: file,
                content: spec.body,
                spec,
              }
            }),
          ),
        ),
      ),
      Effect.map((skills) => skills.filter((skill): skill is FoundSkill => skill !== undefined)),
    )

  return {
    loadManaged: Effect.fn("FolderSkills.loadManaged")(function* () {
      const skills = (yield* Effect.forEach(options.managedFolders, (root) => read(root))).flat()
      state.managed = new Map(skills.map((skill) => [skill.id, skill]))
    }),
    touch: Effect.fn("FolderSkills.touch")(function* (sessionID: string, file: string) {
      state.files.set(sessionID, new Set([...(state.files.get(sessionID) ?? []), file]))
      const roots = nestedRootsFor(file, options.project).filter((item) => !state.scanned.has(item.root))
      for (const item of roots) state.scanned.add(item.root)
      const skills = (yield* Effect.forEach(roots, (item) => read(item.root, item.prefix))).flat()
      for (const skill of skills) state.nested.set(skill.id, skill)
      return skills.length > 0
    }),
    found: () => [...state.nested.values(), ...state.managed.values()],
    managed: (id) => state.managed.get(id)?.spec,
    pathsActive: (sessionID, patterns) =>
      [...(state.files.get(sessionID) ?? [])].some((file) => matchesPaths(patterns, file, options.project)),
  }
}
