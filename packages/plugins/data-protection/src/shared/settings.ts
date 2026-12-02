import path from "path"
import { Result, Schema } from "effect"
import type { InjectionMode } from "../features/injection/screen.js"
import { detectorNames, type DetectorName } from "../features/pii/detectors.js"

const SettingsFile = Schema.Struct({
  pii: Schema.optionalKey(
    Schema.Struct({
      /** `mask` replaces what is found, `warn` only logs how much was found, `off` does nothing. Default `mask`. */
      mode: Schema.optionalKey(Schema.Literals(["mask", "warn", "off"])),
      /** Which kinds to look for. Default: all of them. */
      detectors: Schema.optionalKey(Schema.Array(Schema.Literals(detectorNames)).check(Schema.isMinLength(1))),
    }),
  ),
  injection: Schema.optionalKey(
    Schema.Struct({
      /**
       * What happens to tool output that looks like instructions to an AI: `fence` sends it with a notice to treat it
       * as data, `block` withholds it, `warn` only logs, `off` does nothing. Default `fence`.
       */
      mode: Schema.optionalKey(Schema.Literals(["fence", "block", "warn", "off"])),
    }),
  ),
  retention: Schema.optionalKey(
    Schema.Struct({
      /** Days a session may stay inactive before it is removed, with its subagent sessions. Not set: kept. */
      sessionDays: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 })),
    }),
  ),
})

export interface Settings {
  readonly pii: { readonly mode: "mask" | "warn" | "off"; readonly detectors: readonly DetectorName[] }
  readonly injection: { readonly mode: InjectionMode }
  /** Undefined unless an administrator chose a period: removing sessions is never a default. */
  readonly retention?: { readonly sessionDays: number }
}

export type SettingsResult =
  | { readonly status: "off" }
  | { readonly status: "on"; readonly path: string; readonly settings: Settings; readonly warning?: string }

export const settingsFileName = "data-protection.jsonc"

const defaults: Settings = { pii: { mode: "mask", detectors: [...detectorNames] }, injection: { mode: "fence" } }

/**
 * Reads the administrator's settings. No file means the plugin is off. A file that cannot be read still turns it on
 * with the defaults, masking everything, and says why: masking too much is the safer mistake.
 */
export async function readSettings(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform) {
  const file = settingsPath(env, platform)
  const handle = Bun.file(file)
  if (!(await handle.exists())) return { status: "off" } satisfies SettingsResult
  return parseSettings(file, await handle.text())
}

export function parseSettings(file: string, text: string): SettingsResult {
  const parsed = parseJsonc(text)
  if (!parsed.ok) return { status: "on", path: file, settings: defaults, warning: parsed.error }
  const decoded = Schema.decodeUnknownResult(SettingsFile)(parsed.value, { onExcessProperty: "error" })
  if (Result.isFailure(decoded))
    return { status: "on", path: file, settings: defaults, warning: decoded.failure.message }
  return {
    status: "on",
    path: file,
    settings: {
      pii: {
        mode: decoded.success.pii?.mode ?? defaults.pii.mode,
        detectors: decoded.success.pii?.detectors ?? defaults.pii.detectors,
      },
      injection: { mode: decoded.success.injection?.mode ?? defaults.injection.mode },
      ...(decoded.success.retention === undefined ? {} : { retention: decoded.success.retention }),
    },
  }
}

/** `OPENCODE_DATA_PROTECTION` names another settings file, for a trial before the system copy is deployed. */
export function settingsPath(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform) {
  const explicit = env.OPENCODE_DATA_PROTECTION?.trim()
  if (explicit) return explicit
  // OpenCode's system configuration folder, as OpenCode itself finds it.
  if (platform === "win32") return path.win32.join(env.ProgramData || "C:\\ProgramData", "opencode", settingsFileName)
  if (platform === "darwin") return path.posix.join("/Library/Application Support/opencode", settingsFileName)
  return path.posix.join("/etc/opencode", settingsFileName)
}

function parseJsonc(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: Bun.JSONC.parse(text) }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) }
  }
}
