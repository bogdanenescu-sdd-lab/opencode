import { Result, Schema } from "effect"

const Options = Schema.Struct({
  warnUnapplied: Schema.optionalKey(Schema.Boolean),
})

export interface Settings {
  /** Whether to log, once per skill, the fields a skill sets that are not applied. */
  readonly warnUnapplied: boolean
}

export type SettingsResult =
  | { readonly ok: true; readonly settings: Settings }
  | { readonly ok: false; readonly errors: ReadonlyArray<string> }

/** Plugin options are untyped user input, so they are checked here once. An unknown option is an error, not ignored. */
export function readSettings(options: unknown): SettingsResult {
  const decoded = Schema.decodeUnknownResult(Options)(options ?? {}, { onExcessProperty: "error" })
  if (Result.isFailure(decoded)) return { ok: false, errors: [`Invalid plugin options: ${decoded.failure.message}`] }
  return { ok: true, settings: { warnUnapplied: decoded.success.warnUnapplied ?? true } }
}
