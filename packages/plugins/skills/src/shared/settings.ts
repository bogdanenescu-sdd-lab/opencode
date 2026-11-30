import { Result, Schema } from "effect"

const Options = Schema.Struct({
  warnUnapplied: Schema.optionalKey(Schema.Boolean),
  shellCommands: Schema.optionalKey(Schema.Boolean),
  shellTimeoutMs: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 600_000 }))),
  shellMaxOutputChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 200_000 }))),
  listMaxDescriptionChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 50, maximum: 10_000 }))),
  listBudgetChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 500, maximum: 1_000_000 }))),
})

export interface Settings {
  /** Whether to log, once per skill, the fields a skill sets that are not applied. */
  readonly warnUnapplied: boolean
  /** Whether a skill's `` !`command` `` placeholders are run. Each command still needs OpenCode's shell permission. */
  readonly shellCommands: boolean
  /** How long one skill command may run before it is stopped. */
  readonly shellTimeoutMs: number
  /** Longest output kept from one skill command. */
  readonly shellMaxOutputChars: number
  /** Longest description one skill has in the model's list of skills, `when_to_use` included. */
  readonly listMaxDescriptionChars: number
  /** Most characters the descriptions in the model's list of skills may take together. */
  readonly listBudgetChars: number
}

export type SettingsResult =
  | { readonly ok: true; readonly settings: Settings }
  | { readonly ok: false; readonly errors: ReadonlyArray<string> }

/** Plugin options are untyped user input, so they are checked here once. An unknown option is an error, not ignored. */
export function readSettings(options: unknown): SettingsResult {
  const decoded = Schema.decodeUnknownResult(Options)(options ?? {}, { onExcessProperty: "error" })
  if (Result.isFailure(decoded)) return { ok: false, errors: [`Invalid plugin options: ${decoded.failure.message}`] }
  return {
    ok: true,
    settings: {
      warnUnapplied: decoded.success.warnUnapplied ?? true,
      shellCommands: decoded.success.shellCommands ?? true,
      shellTimeoutMs: decoded.success.shellTimeoutMs ?? 30_000,
      shellMaxOutputChars: decoded.success.shellMaxOutputChars ?? 10_000,
      // Claude Code's defaults: 1,536 characters per skill, and about 1% of a 200k-token context for the list.
      listMaxDescriptionChars: decoded.success.listMaxDescriptionChars ?? 1_536,
      listBudgetChars: decoded.success.listBudgetChars ?? 8_000,
    },
  }
}
