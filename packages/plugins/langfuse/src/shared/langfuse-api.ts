import { Data, Effect, Option, Schema } from "effect"
import type { Credentials, Settings } from "./settings.js"

export class LangfuseError extends Data.TaggedError("LangfuseError")<{
  /** `unreachable`: no answer. `unauthorized`: the keys were refused. `rejected`: another error status. `invalid-response`: not what Langfuse sends. */
  readonly kind: "unreachable" | "unauthorized" | "rejected" | "invalid-response"
  readonly message: string
  readonly status?: number
}> {}

export interface Health {
  readonly version: string
}

export interface Project {
  readonly id: string
  readonly name: string
}

/** Port: the parts of the Langfuse API the plugin uses. */
export interface LangfuseApi {
  /** Needs no credentials. */
  readonly health: Effect.Effect<Health, LangfuseError>
  /** The project the credentials belong to. Fails with `unauthorized` when the keys are wrong. */
  readonly project: Effect.Effect<Project, LangfuseError>
}

const HealthBody = Schema.Struct({ version: Schema.String })
const ProjectsBody = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
})

const defaultTimeoutMs = 10_000

/** Adapter: calls Langfuse over HTTP at the addresses in the settings. */
export function httpLangfuseApi(input: {
  readonly settings: Pick<Settings, "endpoints">
  readonly credentials: Credentials
  readonly timeoutMs?: number
}): LangfuseApi {
  const authorization = basicAuth(input.credentials)
  const timeoutMs = input.timeoutMs ?? defaultTimeoutMs
  const get = <A, I>(url: string, schema: Schema.Codec<A, I>, headers: Record<string, string>) =>
    request(url, { method: "GET", headers, timeoutMs }).pipe(
      Effect.flatMap((response) => parse(url, response.body, schema)),
    )
  return {
    health: get(input.settings.endpoints.health, HealthBody, {}),
    project: get(input.settings.endpoints.projects, ProjectsBody, { authorization }).pipe(
      Effect.flatMap((body) => {
        const project = body.data[0]
        return project === undefined
          ? Effect.fail(
              new LangfuseError({ kind: "invalid-response", message: "Langfuse returned no project for these keys" }),
            )
          : Effect.succeed(project)
      }),
    ),
  }
}

export function basicAuth(credentials: Credentials) {
  return `Basic ${Buffer.from(`${credentials.publicKey}:${credentials.secretKey}`).toString("base64")}`
}

/** Sends a request and turns every failure into a LangfuseError that never contains the credentials. */
export function request(
  url: string,
  init: {
    readonly method: string
    readonly headers: Record<string, string>
    readonly body?: string
    readonly timeoutMs: number
  },
) {
  return Effect.tryPromise({
    try: async () => {
      const response = await fetch(url, {
        method: init.method,
        headers: init.headers,
        ...(init.body === undefined ? {} : { body: init.body }),
        signal: AbortSignal.timeout(init.timeoutMs),
      })
      return { status: response.status, body: await response.text() }
    },
    catch: () => new LangfuseError({ kind: "unreachable", message: `Cannot reach ${new URL(url).origin}` }),
  }).pipe(
    Effect.flatMap((response) => {
      if (response.status === 401 || response.status === 403)
        return Effect.fail(
          new LangfuseError({
            kind: "unauthorized",
            status: response.status,
            message: `Langfuse refused the API keys (HTTP ${response.status})`,
          }),
        )
      if (response.status >= 400)
        return Effect.fail(
          new LangfuseError({
            kind: "rejected",
            status: response.status,
            message: `Langfuse answered HTTP ${response.status} at ${new URL(url).pathname}`,
          }),
        )
      return Effect.succeed(response)
    }),
  )
}

function parse<A, I>(url: string, body: string, schema: Schema.Codec<A, I>) {
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(body)
  return Option.isSome(decoded)
    ? Effect.succeed(decoded.value)
    : Effect.fail(
        new LangfuseError({
          kind: "invalid-response",
          message: `${new URL(url).pathname} did not answer like Langfuse`,
        }),
      )
}
