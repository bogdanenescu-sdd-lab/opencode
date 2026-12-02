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

/** One observation of a trace, as far as the plugin reads it. */
export interface Observation {
  readonly id: string
  readonly traceId: string
  readonly parentObservationId: string | null
  readonly type: string
  readonly name: string
  /** Empty or absent for observations that are not model calls. */
  readonly model?: string | null
  readonly level: string
  /** ISO 8601. */
  readonly startTime: string
  readonly endTime: string | null
  readonly metadata: Readonly<Record<string, unknown>>
  readonly usageDetails: Readonly<Record<string, number>>
  readonly totalCost: number | null
  /** Seconds. */
  readonly latency: number | null
  /** Seconds. */
  readonly timeToFirstToken: number | null
}

export type Rating = "good" | "bad"

/** Port: the parts of the Langfuse API the plugin uses. */
export interface LangfuseApi {
  /** Needs no credentials. */
  readonly health: Effect.Effect<Health, LangfuseError>
  /** The project the credentials belong to. Fails with `unauthorized` when the keys are wrong. */
  readonly project: Effect.Effect<Project, LangfuseError>
  /** Every observation Langfuse holds for an OpenCode session, up to a limit, in no particular order. */
  readonly observations: (sessionId: string) => Effect.Effect<ReadonlyArray<Observation>, LangfuseError>
  /** Rates a trace. Rating it again replaces the earlier rating, because the score has one id per trace. */
  readonly score: (input: { readonly traceId: string; readonly rating: Rating }) => Effect.Effect<void, LangfuseError>
  /** The traces that hold any observation of an OpenCode session, up to a limit. */
  readonly traceIds: (sessionId: string) => Effect.Effect<ReadonlyArray<string>, LangfuseError>
  /** Deletes traces with their observations and scores. Langfuse removes them in the background. */
  readonly deleteTraces: (traceIds: ReadonlyArray<string>) => Effect.Effect<void, LangfuseError>
}

/** The name of the score a rating is stored under in Langfuse. */
export const feedbackScoreName = "user-feedback"

// Pages of this size, at most this many: a session's history is bounded, so a huge one is cut rather than slow.
const observationsPageSize = 1_000
const observationsMaxPages = 5
// Finding traces to delete reads further; what is beyond is found on the next attempt, once these are gone.
const traceIdsMaxPages = 50

const HealthBody = Schema.Struct({ version: Schema.String })
const ProjectsBody = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
})

const ObservationsBody = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      traceId: Schema.String,
      parentObservationId: Schema.NullOr(Schema.String),
      type: Schema.String,
      name: Schema.String,
      model: Schema.optionalKey(Schema.NullOr(Schema.String)),
      level: Schema.String,
      startTime: Schema.String,
      endTime: Schema.NullOr(Schema.String),
      metadata: Schema.Record(Schema.String, Schema.Unknown),
      usageDetails: Schema.Record(Schema.String, Schema.Number),
      totalCost: Schema.NullOr(Schema.Number),
      latency: Schema.NullOr(Schema.Number),
      timeToFirstToken: Schema.NullOr(Schema.Number),
    }),
  ),
  meta: Schema.optionalKey(Schema.Struct({ cursor: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
})

const TraceIdsBody = Schema.Struct({
  data: Schema.Array(Schema.Struct({ traceId: Schema.String })),
  meta: Schema.optionalKey(Schema.Struct({ cursor: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
})

const defaultTimeoutMs = 10_000

/** Adapter: calls Langfuse over HTTP at the addresses in the settings. */
export function httpLangfuseApi(input: {
  readonly settings: Pick<Settings, "endpoints" | "environment">
  readonly credentials: Credentials
  readonly timeoutMs?: number
}): LangfuseApi {
  const authorization = basicAuth(input.credentials)
  const timeoutMs = input.timeoutMs ?? defaultTimeoutMs
  const get = <A, I>(url: string, schema: Schema.Codec<A, I>, headers: Record<string, string>) =>
    request(url, { method: "GET", headers, timeoutMs }).pipe(
      Effect.flatMap((response) => parse(url, response.body, schema)),
    )
  const observationsPage = (sessionId: string, cursor: string | undefined) => {
    const url = new URL(input.settings.endpoints.observations)
    url.searchParams.set("sessionId", sessionId)
    url.searchParams.set("fields", "core,basic,time,metadata,model,usage,metrics")
    url.searchParams.set("limit", String(observationsPageSize))
    if (cursor !== undefined) url.searchParams.set("cursor", cursor)
    return get(url.href, ObservationsBody, { authorization })
  }
  const observations = (sessionId: string) =>
    Effect.gen(function* () {
      const found: Observation[] = []
      let cursor: string | undefined
      for (let page = 0; page < observationsMaxPages; page++) {
        const body = yield* observationsPage(sessionId, cursor)
        found.push(...body.data)
        cursor = body.meta?.cursor ?? undefined
        if (cursor === undefined || body.data.length === 0) break
      }
      return found
    })
  const traceIds = (sessionId: string) =>
    Effect.gen(function* () {
      const found = new Set<string>()
      let cursor: string | undefined
      for (let page = 0; page < traceIdsMaxPages; page++) {
        const url = new URL(input.settings.endpoints.observations)
        url.searchParams.set("sessionId", sessionId)
        url.searchParams.set("fields", "core")
        url.searchParams.set("limit", String(observationsPageSize))
        if (cursor !== undefined) url.searchParams.set("cursor", cursor)
        const body = yield* get(url.href, TraceIdsBody, { authorization })
        for (const observation of body.data) found.add(observation.traceId)
        cursor = body.meta?.cursor ?? undefined
        if (cursor === undefined || body.data.length === 0) break
      }
      return [...found]
    })
  const deleteTraces = (ids: ReadonlyArray<string>) =>
    ids.length === 0
      ? Effect.void
      : request(input.settings.endpoints.deleteTraces, {
          method: "DELETE",
          headers: { authorization, "content-type": "application/json" },
          body: JSON.stringify({ traceIds: ids }),
          timeoutMs,
        }).pipe(Effect.asVoid)
  const score = (scored: { readonly traceId: string; readonly rating: Rating }) =>
    request(input.settings.endpoints.scores, {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({
        // One id per trace, so rating again updates the score instead of adding another.
        id: `opencode-feedback-${scored.traceId}`,
        traceId: scored.traceId,
        name: feedbackScoreName,
        dataType: "BOOLEAN",
        value: scored.rating === "good" ? 1 : 0,
        environment: input.settings.environment,
      }),
      timeoutMs,
    }).pipe(Effect.asVoid)
  return {
    score,
    observations,
    traceIds,
    deleteTraces,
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
