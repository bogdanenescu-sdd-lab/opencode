import { Effect } from "effect"
import type { SkillSpec } from "../catalog/domain.js"
import { commandDescription, expandArguments, skillBlock, typedCommand } from "./domain.js"

/** Skill fields this feature applies. */
export const appliedFields = ["arguments", "argument-hint", "user-invocable"] as const

/** What OpenCode hands a command when the user runs it. */
export interface Invocation<SessionID extends string = string> {
  readonly sessionID: SessionID
  readonly prompt: { readonly text: string }
}

export interface CommandDefinition<SessionID extends string = string> {
  readonly name: string
  readonly description?: string
  readonly execute: (input: Invocation<SessionID>) => Effect.Effect<void, unknown>
}

export interface CommandPorts<SessionID extends string> {
  /** Names of every command OpenCode has now, including the ones this feature added. */
  readonly existing: () => Effect.Effect<ReadonlyArray<string>, unknown>
  /**
   * Sends the user's message for the skill: `typed` is what the user typed, `block` the skill's instructions with
   * arguments and command output filled in.
   */
  readonly prompt: (input: {
    readonly sessionID: SessionID
    readonly skillID: string
    readonly typed: string
    readonly block: string
  }) => Effect.Effect<void, unknown>
  /** Finishes the skill's text after its arguments are filled in, such as running its shell commands. */
  readonly prepare: (input: {
    readonly sessionID: SessionID
    readonly skill: SkillSpec
    readonly text: string
  }) => Effect.Effect<string, unknown>
  readonly warn: (message: string) => Effect.Effect<void>
  readonly projectDirectory: string
  /** Names the terminal UI uses for its own commands, which a skill command must not take. */
  readonly reserved?: ReadonlySet<string>
}

export interface SkillCommands<SessionID extends string> {
  /** Works out which skills get a command. Call after the skills change, then have OpenCode reload its commands. */
  readonly update: (skills: ReadonlyArray<SkillSpec>) => Effect.Effect<void>
  /** The commands to add, for OpenCode's command editor. */
  readonly definitions: () => ReadonlyArray<CommandDefinition<SessionID>>
  /** IDs of skills that got no command because another command has the name. */
  readonly clashing: () => ReadonlySet<string>
}

/**
 * One `/skill-name` command per skill the user may invoke. A name another command already uses (such as `/init`,
 * `/review` or a command from config) is left to that command and reported once.
 */
export function createSkillCommands<SessionID extends string>(
  ports: CommandPorts<SessionID>,
): SkillCommands<SessionID> {
  const state = {
    skills: [] as ReadonlyArray<SkillSpec>,
    registered: new Set<string>(),
    reported: new Set<string>(),
    clashing: new Set<string>(),
  }

  const update = Effect.fn("SkillCommands.update")(function* (skills: ReadonlyArray<SkillSpec>) {
    const existing = yield* ports.existing().pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>))
    const taken = new Set([...existing.filter((name) => !state.registered.has(name)), ...(ports.reserved ?? [])])
    const invocable = skills.filter((skill) => skill.userInvocable)
    const clashing = invocable.filter((skill) => taken.has(skill.id))
    state.clashing = new Set(clashing.map((skill) => skill.id))
    yield* Effect.forEach(
      clashing.filter((skill) => !state.reported.has(skill.id)),
      (skill) => {
        state.reported.add(skill.id)
        return ports.warn(
          ports.reserved?.has(skill.id)
            ? `Skill "${skill.id}" gets no /${skill.id} command: the terminal UI has its own /${skill.id}.`
            : `Skill "${skill.id}" gets no /${skill.id} command: another command already has that name.`,
        )
      },
      { discard: true },
    )
    state.skills = invocable.filter((skill) => !taken.has(skill.id))
    state.registered = new Set(state.skills.map((skill) => skill.id))
  })

  const definition = (skill: SkillSpec): CommandDefinition<SessionID> => ({
    name: skill.id,
    description: commandDescription(skill),
    execute: (input) =>
      Effect.gen(function* () {
        const body = yield* ports.prepare({
          sessionID: input.sessionID,
          skill,
          text: expandArguments(skill.body, {
            raw: input.prompt.text,
            names: skill.arguments,
            skillDirectory: skill.directory,
            projectDirectory: ports.projectDirectory,
            sessionID: input.sessionID,
          }),
        })
        yield* ports.prompt({
          sessionID: input.sessionID,
          skillID: skill.id,
          typed: typedCommand(skill.id, input.prompt.text),
          block: skillBlock({ name: skill.name, directory: skill.directory, body }),
        })
      }),
  })

  return { update, definitions: () => state.skills.map(definition), clashing: () => state.clashing }
}
