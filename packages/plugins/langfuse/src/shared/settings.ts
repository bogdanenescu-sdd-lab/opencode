import { Result, Schema } from "effect"

// Every Langfuse address the plugin uses can be changed, so it works behind a reverse proxy, under a sub-path, or
// with an API that lives on another host than the web UI.
const Endpoints = Schema.Struct({
  traces: Schema.optionalKey(Schema.String),
  health: Schema.optionalKey(Schema.String),
  projects: Schema.optionalKey(Schema.String),
  observations: Schema.optionalKey(Schema.String),
  scores: Schema.optionalKey(Schema.String),
  deleteTraces: Schema.optionalKey(Schema.String),
  traceUrl: Schema.optionalKey(Schema.String),
  sessionUrl: Schema.optionalKey(Schema.String),
})

// Credentials are deliberately not options: config files are often committed.
const Options = Schema.Struct({
  host: Schema.optionalKey(Schema.String),
  endpoints: Schema.optionalKey(Endpoints),
  environment: Schema.optionalKey(Schema.String),
  captureContent: Schema.optionalKey(Schema.Boolean),
  contentMaxChars: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 100_000 }))),
  eraseWithSession: Schema.optionalKey(Schema.Boolean),
})

export const defaultHost = "http://localhost:3000"

/** Paths are joined to the host. A value starting with http:// or https:// replaces the whole address. */
export const defaultEndpoints = {
  traces: "/api/public/otel/v1/traces",
  health: "/api/public/health",
  projects: "/api/public/projects",
  /** Where a session's past turns are read back from. */
  observations: "/api/public/v2/observations",
  /** Where feedback on a turn is sent. */
  scores: "/api/public/scores",
  /** Where the traces of a deleted session are deleted. */
  deleteTraces: "/api/public/traces",
  /** A link to open a trace in the Langfuse UI. `{host}`, `{projectId}` and `{traceId}` are filled in. */
  traceUrl: "{host}/project/{projectId}/traces/{traceId}",
  /** A link to open a session, all the traces of one OpenCode session, in the Langfuse UI. `{sessionId}` is filled in too. */
  sessionUrl: "{host}/project/{projectId}/sessions/{sessionId}",
}

export const defaultEnvironment = "opencode"

/** Longest prompt, answer, tool input or tool output kept, in characters. */
export const defaultContentMaxChars = 10_000

export interface Settings {
  /** Without a trailing slash. */
  readonly host: string
  /** Absolute URLs, except `traceUrl`, which is a template. */
  readonly endpoints: typeof defaultEndpoints
  readonly environment: string
  /** Whether prompts, answers and tool input and output are sent. Off unless asked for. */
  readonly captureContent: boolean
  /** Longest piece of content kept. Longer content is cut, with a note of how much was left out. */
  readonly contentMaxChars: number
  /** Whether deleting an OpenCode session deletes its traces in Langfuse. On unless turned off. */
  readonly eraseWithSession: boolean
}

export interface Credentials {
  readonly publicKey: string
  readonly secretKey: string
}

export type SettingsResult =
  | { readonly ok: true; readonly settings: Settings }
  | { readonly ok: false; readonly errors: ReadonlyArray<string> }

/**
 * Plugin options and environment are untyped user input, so they are validated here once. Invalid input disables the
 * plugin with a reason instead of falling back to defaults, so traces never go to an address nobody chose.
 */
export function readSettings(options: unknown, env: Readonly<Record<string, string | undefined>> = {}): SettingsResult {
  const decoded = Schema.decodeUnknownResult(Options)(options ?? {}, { onExcessProperty: "error" })
  if (Result.isFailure(decoded)) return { ok: false, errors: [`Invalid plugin options: ${decoded.failure.message}`] }

  const hostValue = decoded.success.host ?? nonEmpty(env.LANGFUSE_HOST) ?? defaultHost
  const environment = decoded.success.environment ?? defaultEnvironment
  const host = parseHost(hostValue)
  const errors = [
    ...(host === undefined ? [`host must be an http:// or https:// URL, got "${hostValue}"`] : []),
    ...(validEnvironment(environment)
      ? []
      : [
          `environment must be lowercase letters, digits, "-" or "_", at most 40 characters, and not start with "langfuse", got "${environment}"`,
        ]),
  ]
  if (host === undefined) return { ok: false, errors }

  const configured = decoded.success.endpoints ?? {}
  const resolved = (["traces", "health", "projects", "observations", "scores", "deleteTraces"] as const).map(
    (name) => [name, resolveEndpoint(host, configured[name] ?? defaultEndpoints[name])] as const,
  )
  const traceUrl = configured.traceUrl ?? defaultEndpoints.traceUrl
  const sessionUrl = configured.sessionUrl ?? defaultEndpoints.sessionUrl
  const endpointErrors = [
    ...resolved.flatMap(([name, url]) =>
      url === undefined
        ? [`endpoints.${name} must be a path starting with "/" or an http(s) URL, got "${configured[name]}"`]
        : [],
    ),
    ...(traceUrl.includes("{traceId}") ? [] : [`endpoints.traceUrl must contain {traceId}, got "${traceUrl}"`]),
    ...(sessionUrl.includes("{sessionId}")
      ? []
      : [`endpoints.sessionUrl must contain {sessionId}, got "${sessionUrl}"`]),
  ]
  const all = [...errors, ...endpointErrors]
  if (all.length > 0) return { ok: false, errors: all }

  const urls = Object.fromEntries(resolved.map(([name, url]) => [name, url ?? ""]))
  return {
    ok: true,
    settings: {
      host,
      endpoints: {
        traces: urls.traces,
        health: urls.health,
        projects: urls.projects,
        observations: urls.observations,
        scores: urls.scores,
        deleteTraces: urls.deleteTraces,
        traceUrl,
        sessionUrl,
      },
      environment,
      captureContent: decoded.success.captureContent ?? false,
      contentMaxChars: decoded.success.contentMaxChars ?? defaultContentMaxChars,
      eraseWithSession: decoded.success.eraseWithSession ?? true,
    },
  }
}

export function readCredentials(env: Readonly<Record<string, string | undefined>>): Credentials | undefined {
  const publicKey = nonEmpty(env.LANGFUSE_PUBLIC_KEY)
  const secretKey = nonEmpty(env.LANGFUSE_SECRET_KEY)
  return publicKey === undefined || secretKey === undefined ? undefined : { publicKey, secretKey }
}

/** The address of a trace in the Langfuse UI. */
export function traceUrl(settings: Settings, input: { readonly projectId: string; readonly traceId: string }) {
  return settings.endpoints.traceUrl
    .replaceAll("{host}", settings.host)
    .replaceAll("{projectId}", encodeURIComponent(input.projectId))
    .replaceAll("{traceId}", encodeURIComponent(input.traceId))
}

/** The address of all the traces of one OpenCode session in the Langfuse UI. */
export function sessionUrl(settings: Settings, input: { readonly projectId: string; readonly sessionId: string }) {
  return settings.endpoints.sessionUrl
    .replaceAll("{host}", settings.host)
    .replaceAll("{projectId}", encodeURIComponent(input.projectId))
    .replaceAll("{sessionId}", encodeURIComponent(input.sessionId))
}

function parseHost(value: string) {
  const url = parseUrl(value.trim())
  if (url === undefined || url.search !== "" || url.hash !== "") return undefined
  return url.href.replace(/\/+$/, "")
}

function resolveEndpoint(host: string, value: string) {
  if (/^https?:\/\//i.test(value)) return parseUrl(value)?.href
  if (value.startsWith("/")) return parseUrl(host + value)?.href
  return undefined
}

function parseUrl(value: string) {
  const url = URL.parse(value)
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") ? url : undefined
}

// Langfuse rejects other environment names.
function validEnvironment(value: string) {
  return /^[a-z0-9_-]{1,40}$/.test(value) && !value.startsWith("langfuse")
}

function nonEmpty(value: string | undefined) {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === "" ? undefined : trimmed
}
