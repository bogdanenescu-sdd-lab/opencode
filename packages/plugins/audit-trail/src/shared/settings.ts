import os from "os"
import path from "path"
import { Result, Schema } from "effect"

const SettingsFile = Schema.Struct({
  /** Where the daily record files go. Default: `audit` in OpenCode's data folder. */
  directory: Schema.optionalKey(Schema.String),
  /** Whether each entry names the operating system user and host. On by default: an audit record says who acted. */
  user: Schema.optionalKey(Schema.Boolean),
  /** Days a day's record is kept before it is removed. Default 180, about six months. */
  retentionDays: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 }))),
  /** A copy of the record for an OpenTelemetry collector, such as one in the organisation's EU region. */
  export: Schema.optionalKey(
    Schema.Struct({
      /** The collector's OTLP/HTTP address; `/v1/logs` is added. `https`, or `http` to this machine only. */
      endpoint: Schema.String,
      /** Headers to send, such as authorisation. `{env:NAME}` is replaced from the environment. */
      headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      /** Seconds between sends. Default 5. */
      intervalSeconds: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3600 }))),
    }),
  ),
})

export interface ExportSettings {
  readonly endpoint: string
  readonly headers: Readonly<Record<string, string>>
  readonly intervalSeconds: number
}

export const defaultRetentionDays = 180

export interface Settings {
  readonly directory: string
  readonly user: boolean
  readonly retentionDays: number
  readonly export?: ExportSettings
}

export type SettingsResult =
  | { readonly status: "off" }
  | { readonly status: "on"; readonly path: string; readonly settings: Settings; readonly warning?: string }

export const settingsFileName = "audit-trail.jsonc"

/**
 * Reads the administrator's settings. No file means the plugin is off. A file that cannot be read still turns the
 * record on with the defaults, and says why: for an audit record, recording too much is the safer mistake.
 */
export async function readSettings(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform) {
  const file = settingsPath(env, platform)
  const handle = Bun.file(file)
  if (!(await handle.exists())) return { status: "off" } satisfies SettingsResult
  return parseSettings(file, await handle.text(), env)
}

export function parseSettings(
  file: string,
  text: string,
  env: Readonly<Record<string, string | undefined>>,
): SettingsResult {
  const defaults = { directory: defaultDirectory(env), user: true, retentionDays: defaultRetentionDays }
  const parsed = parseJsonc(text)
  if (!parsed.ok) return { status: "on", path: file, settings: defaults, warning: parsed.error }
  const decoded = Schema.decodeUnknownResult(SettingsFile)(parsed.value, { onExcessProperty: "error" })
  if (Result.isFailure(decoded))
    return { status: "on", path: file, settings: defaults, warning: decoded.failure.message }
  return {
    status: "on",
    path: file,
    settings: {
      directory: decoded.success.directory ?? defaults.directory,
      user: decoded.success.user ?? true,
      retentionDays: decoded.success.retentionDays ?? defaultRetentionDays,
      ...(decoded.success.export === undefined
        ? {}
        : {
            export: {
              endpoint: decoded.success.export.endpoint,
              headers: decoded.success.export.headers ?? {},
              intervalSeconds: decoded.success.export.intervalSeconds ?? 5,
            },
          }),
    },
  }
}

/** `OPENCODE_AUDIT_TRAIL` names another settings file, for a trial before the system copy is deployed. */
export function settingsPath(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform) {
  const explicit = env.OPENCODE_AUDIT_TRAIL?.trim()
  if (explicit) return explicit
  // OpenCode's system configuration folder, as OpenCode itself finds it.
  if (platform === "win32") return path.win32.join(env.ProgramData || "C:\\ProgramData", "opencode", settingsFileName)
  if (platform === "darwin") return path.posix.join("/Library/Application Support/opencode", settingsFileName)
  return path.posix.join("/etc/opencode", settingsFileName)
}

/** OpenCode's data folder, as it finds it on every system, with `audit` in it. */
function defaultDirectory(env: Readonly<Record<string, string | undefined>>) {
  const data = env.XDG_DATA_HOME?.trim() || path.join(env.HOME?.trim() || os.homedir(), ".local", "share")
  return path.join(data, "opencode", "audit")
}

function parseJsonc(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: Bun.JSONC.parse(text) }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) }
  }
}
