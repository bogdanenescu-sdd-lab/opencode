import { afterEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { LangfuseError } from "../../shared/langfuse-api.js"
import { readSettings, type Settings } from "../../shared/settings.js"
import { httpTraceSink, sharedIds } from "./adapters.js"

// A real HTTP server stands in for Langfuse, so the request the adapter sends is checked as it arrives.
const credentials = { publicKey: "pk-test", secretKey: "sk-test-secret" }
const servers: Array<ReturnType<typeof Bun.serve>> = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)))
})

const received: Array<{ method: string; path: string; headers: Headers; body: string }> = []
const serve = (answer: () => Response = () => Response.json({ ok: true })) => {
  received.length = 0
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      received.push({
        method: request.method,
        path: new URL(request.url).pathname,
        headers: request.headers,
        body: await request.text(),
      })
      return answer()
    },
  })
  servers.push(server)
  return `http://127.0.0.1:${server.port}`
}
const settings = (options: object): Settings => {
  const result = readSettings(options)
  if (!result.ok) throw new Error(result.errors.join("; "))
  return result.settings
}
const failure = (effect: Effect.Effect<void, LangfuseError>) => Effect.runPromise(Effect.flip(effect))

describe("httpTraceSink", () => {
  test("posts the batch as JSON with the keys and the ingestion version", async () => {
    const host = serve()
    const sink = httpTraceSink({ settings: settings({ host }), credentials })
    await Effect.runPromise(sink.send({ resourceSpans: [{ spans: ["x"] }] }))
    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject({ method: "POST", path: "/api/public/otel/v1/traces" })
    expect(received[0]?.headers.get("content-type")).toBe("application/json")
    expect(received[0]?.headers.get("x-langfuse-ingestion-version")).toBe("4")
    expect(received[0]?.headers.get("authorization")).toBe(
      `Basic ${Buffer.from("pk-test:sk-test-secret").toString("base64")}`,
    )
    expect(JSON.parse(received[0]?.body ?? "")).toEqual({ resourceSpans: [{ spans: ["x"] }] })
  })

  test("posts to a configured endpoint under a sub-path", async () => {
    const host = serve()
    const sink = httpTraceSink({
      settings: settings({ host: `${host}/lf`, endpoints: { traces: "/otlp" } }),
      credentials,
    })
    await Effect.runPromise(sink.send({}))
    expect(received[0]?.path).toBe("/lf/otlp")
  })

  test("posts to an endpoint on another host", async () => {
    const other = serve()
    const unused = serve()
    const sink = httpTraceSink({
      settings: settings({ host: unused, endpoints: { traces: `${other}/collector` } }),
      credentials,
    })
    await Effect.runPromise(sink.send({}))
    expect(received.map((item) => item.path)).toEqual(["/collector"])
  })

  test("tells refused keys, a server error and no answer apart, without leaking a key", async () => {
    const refused = httpTraceSink({
      settings: settings({ host: serve(() => new Response("no", { status: 401 })) }),
      credentials,
    })
    const error = await failure(refused.send({}))
    expect(error).toMatchObject({ kind: "unauthorized", status: 401 })
    expect(JSON.stringify(error)).not.toContain("sk-test-secret")

    const broken = httpTraceSink({
      settings: settings({ host: serve(() => new Response("x", { status: 503 })) }),
      credentials,
    })
    expect(await failure(broken.send({}))).toMatchObject({ kind: "rejected", status: 503 })

    const host = serve()
    await Promise.all(servers.splice(0).map((server) => server.stop(true)))
    expect(await failure(httpTraceSink({ settings: settings({ host }), credentials }).send({}))).toMatchObject({
      kind: "unreachable",
    })
  })

  test("gives up on a request that takes too long", async () => {
    const hanging = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Promise<Response>(() => {}) })
    servers.push(hanging)
    const sink = httpTraceSink({
      settings: settings({ host: `http://127.0.0.1:${hanging.port}` }),
      credentials,
      timeoutMs: 50,
    })
    expect(await failure(sink.send({}))).toMatchObject({ kind: "unreachable" })
  })
})

describe("sharedIds", () => {
  test("makes lowercase hex ids of the OpenTelemetry sizes, one per key", () => {
    const ids = sharedIds(new Map())
    expect(ids.trace("turn:a")).toMatch(/^[0-9a-f]{32}$/)
    expect(ids.span("step:a")).toMatch(/^[0-9a-f]{16}$/)
    expect(ids.trace("turn:a")).toBe(ids.trace("turn:a"))
    expect(ids.trace("turn:a")).not.toBe(ids.trace("turn:b"))
  })

  test("copies that share what they know name a turn alike", () => {
    const known = new Map<string, string>()
    expect(sharedIds(known).trace("turn:s:1")).toBe(sharedIds(known).trace("turn:s:1"))
    expect(sharedIds(new Map()).trace("turn:s:1")).not.toBe(sharedIds(known).trace("turn:s:1"))
  })

  test("keeps only the most recent keys", () => {
    const known = new Map<string, string>()
    const ids = sharedIds(known, 2)
    ids.span("a")
    ids.span("b")
    ids.span("c")
    expect([...known.keys()]).toEqual(["span:b", "span:c"])
  })
})
