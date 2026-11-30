import { Result, Schema } from "effect"

const Options = Schema.Struct({
  warnUnapplied: Schema.optionalKey(Schema.Boolean),
  shellCommands: Schema.optionalKey(Schema.Boolean),
  shellTimeoutMs: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 600_000 }))),
  shellMaxOutputChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 200_000 }))),
  listMaxDescriptionChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 50, maximum: 10_000 }))),
  listBudgetChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 500, maximum: 1_000_000 }))),
  keepSkillChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))),
  keepSkillsTotalChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4_000_000 }))),
  managedSkillFolders: Schema.optionalKey(Schema.Array(Schema.String)),
  remoteSkills: Schema.optionalKey(Schema.Array(Schema.String)),
  remoteRefreshMinutes: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_080 }))),
  remoteMaxFileBytes: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 50_000_000 }))),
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
  /** Most characters of one skill attached again after the conversation is summarized. 0 turns this off. */
  readonly keepSkillChars: number
  /** Most characters of all skills attached again after the conversation is summarized. */
  readonly keepSkillsTotalChars: number
  /** Company-managed skill folders. Undefined means Claude Code's managed folder for the platform. */
  readonly managedSkillFolders?: ReadonlyArray<string>
  /** Web skill indexes (`<url>/index.json`) to load and keep fresh. */
  readonly remoteSkills: ReadonlyArray<string>
  readonly remoteRefreshMinutes: number
  /** Largest file a web skill may have. */
  readonly remoteMaxFileBytes: number
}

export type SettingsResult =
  | { readonly ok: true; readonly settings: Settings }
  | { readonly ok: false; readonly errors: ReadonlyArray<string> }

/** Plugin options are untyped user input, so they are checked here once. An unknown option is an error, not ignored. */
export function readSettings(options: unknown): SettingsResult {
  const decoded = Schema.decodeUnknownResult(Options)(options ?? {}, { onExcessProperty: "error" })
  if (Result.isFailure(decoded)) return { ok: false, errors: [`Invalid plugin options: ${decoded.failure.message}`] }
  const badUrls = (decoded.success.remoteSkills ?? []).filter((url) => !/^https?:\/\//.test(url) || !URL.canParse(url))
  if (badUrls.length > 0)
    return { ok: false, errors: [`remoteSkills must be http:// or https:// URLs, got ${badUrls.join(", ")}`] }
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
      // Claude Code keeps about 5,000 tokens of each skill and 25,000 in all; about 4 characters a token.
      keepSkillChars: decoded.success.keepSkillChars ?? 20_000,
      keepSkillsTotalChars: decoded.success.keepSkillsTotalChars ?? 100_000,
      ...(decoded.success.managedSkillFolders === undefined
        ? {}
        : { managedSkillFolders: decoded.success.managedSkillFolders }),
      remoteSkills: decoded.success.remoteSkills ?? [],
      remoteRefreshMinutes: decoded.success.remoteRefreshMinutes ?? 60,
      remoteMaxFileBytes: decoded.success.remoteMaxFileBytes ?? 1_000_000,
    },
  }
}
