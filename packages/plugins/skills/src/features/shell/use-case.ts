import { Effect, Schema } from "effect"
import { commandParts, fillPlaceholders, findPlaceholders, formatOutput } from "./domain.js"

/** Skill fields this feature applies. */
export const appliedFields = ["shell"] as const

export interface CommandResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export class ShellCommandFailed extends Schema.TaggedError<ShellCommandFailed>()("Skills.ShellCommandFailed", {
  command: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `The skill's command \`${this.command}\` ${this.reason}`
  }
}

export interface ShellPorts<SessionID extends string> {
  /**
   * Asks OpenCode whether the session may run the command, prompting the user when its rules say to ask. `parts` are
   * the separate commands inside it, which are what the rules are checked against.
   */
  readonly allow: (input: {
    readonly sessionID: SessionID
    readonly command: string
    readonly parts: ReadonlyArray<string>
  }) => Effect.Effect<void, unknown>
  readonly run: (input: {
    readonly command: string
    readonly shell: "bash" | "powershell"
  }) => Effect.Effect<CommandResult, unknown>
}

export interface ShellOptions {
  /** When false, commands are not run and each placeholder says so. */
  readonly enabled: boolean
  /** Longest output kept from one command. */
  readonly maxOutputChars: number
}

/**
 * Runs a skill's commands one after another and puts their output in place. A command that is refused, fails to
 * start or exits with an error stops the skill, the same as in Claude Code, so the model never acts on half the
 * context it was meant to get.
 */
export function runSkillCommands<SessionID extends string>(ports: ShellPorts<SessionID>, options: ShellOptions) {
  return Effect.fn("SkillShell.run")(function* (input: {
    readonly text: string
    readonly sessionID: SessionID
    readonly shell?: "bash" | "powershell"
  }) {
    const placeholders = findPlaceholders(input.text)
    if (placeholders.length === 0) return input.text
    if (!options.enabled)
      return fillPlaceholders(
        input.text,
        placeholders,
        placeholders.map(() => "[shell command not run: turned off in the skills plugin's options]"),
      )
    const outputs = yield* Effect.forEach(placeholders, (placeholder) =>
      Effect.gen(function* () {
        yield* ports
          .allow({ sessionID: input.sessionID, command: placeholder.command, parts: commandParts(placeholder.command) })
          .pipe(
            Effect.mapError(() => new ShellCommandFailed({ command: placeholder.command, reason: "was not allowed." })),
          )
        const result = yield* ports.run({ command: placeholder.command, shell: input.shell ?? "bash" }).pipe(
          Effect.mapError(
            (error) =>
              new ShellCommandFailed({
                command: placeholder.command,
                reason: `could not run: ${error instanceof Error ? error.message : String(error)}`,
              }),
          ),
        )
        if (result.exitCode !== 0)
          return yield* new ShellCommandFailed({
            command: placeholder.command,
            reason: `exited with ${result.exitCode}${result.stderr.trim() === "" ? "." : `: ${formatOutput(result.stderr, 500)}`}`,
          })
        return formatOutput(result.stdout, options.maxOutputChars)
      }),
    )
    return fillPlaceholders(input.text, placeholders, outputs)
  })
}
