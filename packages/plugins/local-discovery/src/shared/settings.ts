import { Result, Schema } from "effect"

// The key is read from an environment variable named here, not given in the options: config files are often committed.
const EndpointOptions = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  baseURL: Schema.String,
  apiKeyEnv: Schema.optionalKey(Schema.String),
  includeUnloaded: Schema.optionalKey(Schema.Boolean),
})

const Options = Schema.Struct({
  providers: Schema.optionalKey(Schema.Record(Schema.String, EndpointOptions)),
  refreshSeconds: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 3600 }))),
  compactionBuffer: Schema.optionalKey(Schema.String),
})

/** The provider the environment variables describe, so a launch line needs no config file. */
export const envProviderID = "local"
export const envProviderName = "Local models"
export const defaultRefreshSeconds = 30
/** Share of the window left free when compaction starts, which is also the room its summary gets. */
export const defaultCompactionBuffer = "30%"

export interface Endpoint {
  readonly providerID: string
  readonly name: string
  /** The OpenAI-compatible base, such as `http://host:8888/v1`, without a trailing slash. */
  readonly baseURL: string
  readonly apiKey?: string
  /** Whether models the server lists but has not loaded are offered too. Off unless asked for. */
  readonly includeUnloaded: boolean
}

export interface Settings {
  readonly endpoints: readonly Endpoint[]
  readonly refreshSeconds: number
  /** Share of each discovered window, 0 to 0.9, left free when compaction starts. */
  readonly compactionBuffer: number
}

export type SettingsResult =
  | { readonly ok: true; readonly settings: Settings }
  | { readonly ok: false; readonly errors: readonly string[] }

/**
 * Plugin options and environment are untyped user input, so they are validated here once. Invalid input turns the
 * plugin off with a reason rather than guessing which server was meant.
 */
export function readSettings(options: unknown, env: Readonly<Record<string, string | undefined>>): SettingsResult {
  const decoded = Schema.decodeUnknownResult(Options)(options ?? {}, { onExcessProperty: "error" })
  if (Result.isFailure(decoded)) return { ok: false, errors: [`Invalid plugin options: ${decoded.failure.message}`] }

  const fromOptions = Object.entries(decoded.success.providers ?? {}).map(([providerID, item]) => ({
    providerID,
    name: nonEmpty(item.name) ?? providerID,
    baseURL: item.baseURL,
    apiKey: item.apiKeyEnv === undefined ? undefined : nonEmpty(env[item.apiKeyEnv]),
    includeUnloaded: item.includeUnloaded ?? false,
  }))
  const url = nonEmpty(env.OPENCODE_DISCOVER_URL)
  const fromEnv =
    url === undefined
      ? []
      : [
          {
            providerID: nonEmpty(env.OPENCODE_DISCOVER_PROVIDER) ?? envProviderID,
            name: nonEmpty(env.OPENCODE_DISCOVER_NAME) ?? envProviderName,
            baseURL: url,
            apiKey: nonEmpty(env.OPENCODE_DISCOVER_API_KEY),
            includeUnloaded: false,
          },
        ]
  const all = [...fromOptions, ...fromEnv]
  const bufferText =
    decoded.success.compactionBuffer ?? nonEmpty(env.OPENCODE_DISCOVER_COMPACTION_BUFFER) ?? defaultCompactionBuffer
  const compactionBuffer = parseShare(bufferText)
  const errors = [
    ...(compactionBuffer === undefined
      ? [`compactionBuffer must be a percentage from "0%" to "90%", got "${bufferText}"`]
      : []),
    ...all.flatMap((item) => [
      ...(validProviderID(item.providerID)
        ? []
        : [`provider ID "${item.providerID}" may use only a-z, 0-9, ".", "_" and "-"`]),
      ...(parseBase(item.baseURL) === undefined
        ? [`baseURL for "${item.providerID}" must be an http:// or https:// URL, got "${item.baseURL}"`]
        : []),
    ]),
    ...fromEnv
      .filter((item) => fromOptions.some((other) => other.providerID === item.providerID))
      .map((item) => `provider "${item.providerID}" is set both in the options and by OPENCODE_DISCOVER_URL`),
  ]
  if (errors.length > 0 || compactionBuffer === undefined) return { ok: false, errors }
  return {
    ok: true,
    settings: {
      endpoints: all.map((item) => ({
        providerID: item.providerID,
        name: item.name,
        baseURL: parseBase(item.baseURL) ?? item.baseURL,
        ...(item.apiKey === undefined ? {} : { apiKey: item.apiKey }),
        includeUnloaded: item.includeUnloaded,
      })),
      refreshSeconds: decoded.success.refreshSeconds ?? defaultRefreshSeconds,
      compactionBuffer,
    },
  }
}

/** An http(s) base without a trailing slash, or undefined when `value` is not one. */
export function parseBase(value: string) {
  if (!URL.canParse(value)) return undefined
  const url = new URL(value)
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "")
}

function parseShare(value: string) {
  const match = /^(\d{1,2})%$/.exec(value.trim())
  if (match === null) return undefined
  const percent = Number(match[1])
  return percent > 90 ? undefined : percent / 100
}

function validProviderID(value: string) {
  return /^[a-z0-9][a-z0-9._-]*$/.test(value)
}

function nonEmpty(value: string | undefined) {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === "" ? undefined : trimmed
}
