import { afterEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { httpLangfuseApi, LangfuseError } from "./langfuse-api.js"
import { readSettings, type Settings } from "./settings.js"

// A real HTTP server stands in for Langfuse, so the adapter's requests, headers and parsing run for real.
const credentials = { publicKey: "pk-test", secretKey: "sk-test-secret" }
const basic = `Basic ${Buffer.from("pk-test:sk-test-secret").toString("base64")}`
const servers: Array<ReturnType<typeof Bun.serve>> = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)))
})

const serve = (fetch: (request: Request) => Response | Promise<Response>) => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch })
  servers.push(server)
  return `http://127.0.0.1:${server.port}`
}
const langfuse = (prefix = "") =>
  serve((request) => {
    const path = new URL(request.url).pathname
    if (path === `${prefix}/api/public/health`) return Response.json({ status: "OK", version: "4.88.0" })
    if (path === `${prefix}/api/public/projects`)
      return request.headers.get("authorization") === basic
        ? Response.json({ data: [{ id: "proj-1", name: "OpenCode" }] })
        : new Response("unauthorized", { status: 401 })
    return new Response("not found", { status: 404 })
  })
const settings = (options: object): Settings => {
  const result = readSettings(options)
  if (!result.ok) throw new Error(result.errors.join("; "))
  return result.settings
}
const run = <A>(effect: Effect.Effect<A, LangfuseError>) => Effect.runPromise(Effect.flip(effect))
const api = (options: object, timeoutMs?: number) =>
  httpLangfuseApi({ settings: settings(options), credentials, ...(timeoutMs === undefined ? {} : { timeoutMs }) })

describe("httpLangfuseApi", () => {
  test("reads the version and the project the keys belong to", async () => {
    const host = langfuse()
    const client = api({ host })
    expect(await Effect.runPromise(client.health)).toEqual({ version: "4.88.0" })
    expect(await Effect.runPromise(client.project)).toEqual({ id: "proj-1", name: "OpenCode" })
  })

  test("uses configured paths under a sub-path", async () => {
    const host = serve((request) => {
      const path = new URL(request.url).pathname
      if (path === "/lf/status") return Response.json({ status: "OK", version: "4.1.0" })
      if (path === "/lf/whoami") return Response.json({ data: [{ id: "p9", name: "Proxied" }] })
      return new Response("nope", { status: 404 })
    })
    const client = api({ host: `${host}/lf`, endpoints: { health: "/status", projects: "/whoami" } })
    expect(await Effect.runPromise(client.health)).toEqual({ version: "4.1.0" })
    expect(await Effect.runPromise(client.project)).toEqual({ id: "p9", name: "Proxied" })
  })

  test("an endpoint can live on another host than the rest", async () => {
    const healthHost = serve(() => Response.json({ status: "OK", version: "elsewhere" }))
    const apiHost = langfuse()
    const client = api({ host: apiHost, endpoints: { health: `${healthHost}/up` } })
    expect(await Effect.runPromise(client.health)).toEqual({ version: "elsewhere" })
    expect(await Effect.runPromise(client.project)).toEqual({ id: "proj-1", name: "OpenCode" })
  })

  test("wrong keys are unauthorized, and the error never contains a key", async () => {
    const host = langfuse()
    const client = httpLangfuseApi({
      settings: settings({ host }),
      credentials: { publicKey: "pk-test", secretKey: "sk-wrong-secret" },
    })
    const error = await run(client.project)
    expect(error).toMatchObject({ kind: "unauthorized", status: 401 })
    expect(JSON.stringify(error)).not.toContain("sk-wrong-secret")
    expect(JSON.stringify(error)).not.toContain(Buffer.from("pk-test:sk-wrong-secret").toString("base64"))
  })

  test("no answer is unreachable", async () => {
    const host = langfuse()
    await Promise.all(servers.splice(0).map((server) => server.stop(true)))
    expect(await run(api({ host }).health)).toMatchObject({ kind: "unreachable" })
  })

  test("a request that takes too long is unreachable", async () => {
    const host = serve(() => new Promise<Response>(() => {}))
    expect(await run(api({ host }, 50).health)).toMatchObject({ kind: "unreachable" })
  })

  test("other error statuses, odd bodies and a missing project are not mistaken for success", async () => {
    expect(await run(api({ host: serve(() => new Response("gone", { status: 404 })) }).health)).toMatchObject({
      kind: "rejected",
      status: 404,
    })
    expect(await run(api({ host: serve(() => new Response("down", { status: 503 })) }).health)).toMatchObject({
      kind: "rejected",
      status: 503,
    })
    expect(await run(api({ host: serve(() => new Response("<html>hello</html>")) }).health)).toMatchObject({
      kind: "invalid-response",
    })
    expect(await run(api({ host: serve(() => Response.json({ data: [] })) }).project)).toMatchObject({
      kind: "invalid-response",
    })
  })
})

describe("observations", () => {
  const row = (id: string) => ({
    id,
    traceId: "trace-1",
    parentObservationId: null,
    type: "AGENT",
    name: "turn",
    level: "DEFAULT",
    startTime: "2026-11-30T08:00:00.000Z",
    endTime: "2026-11-30T08:00:01.000Z",
    metadata: { outcome: "succeeded" },
    usageDetails: {},
    totalCost: null,
    latency: 1,
    timeToFirstToken: null,
    // Langfuse sends many more fields than the plugin reads.
    projectId: "p1",
    model: "",
  })

  test("asks for one session with the keys, and follows the cursor to the end", async () => {
    const seen: URL[] = []
    const host = serve((request) => {
      const url = new URL(request.url)
      seen.push(url)
      if (request.headers.get("authorization") !== basic) return new Response("no", { status: 401 })
      return url.searchParams.get("cursor") === null
        ? Response.json({ data: [row("a"), row("b")], meta: { cursor: "next" } })
        : Response.json({ data: [row("c")], meta: {} })
    })
    const found = await Effect.runPromise(api({ host }).observations("ses 1"))
    expect(found.map((item) => item.id)).toEqual(["a", "b", "c"])
    expect(seen.map((url) => url.pathname)).toEqual(["/api/public/v2/observations", "/api/public/v2/observations"])
    expect(seen[0]?.searchParams.get("sessionId")).toBe("ses 1")
    expect(seen[0]?.searchParams.get("limit")).toBe("1000")
    expect(seen[1]?.searchParams.get("cursor")).toBe("next")
  })

  test("stops after a few pages, however much Langfuse has", async () => {
    let calls = 0
    const host = serve(() => {
      calls++
      return Response.json({ data: [row(`r${calls}`)], meta: { cursor: "more" } })
    })
    expect(await Effect.runPromise(api({ host }).observations("ses_1"))).toHaveLength(5)
    expect(calls).toBe(5)
  })

  test("uses the configured address, and fails like the other calls", async () => {
    const host = serve((request) =>
      new URL(request.url).pathname === "/lf/history"
        ? Response.json({ data: [row("a")] })
        : new Response("no", { status: 404 }),
    )
    expect(
      await Effect.runPromise(api({ host: `${host}/lf`, endpoints: { observations: "/history" } }).observations("s")),
    ).toHaveLength(1)
    expect(await run(api({ host }).observations("s"))).toMatchObject({ kind: "rejected", status: 404 })
    expect(await run(api({ host: serve(() => Response.json({ data: [{ id: 1 }] })) }).observations("s"))).toMatchObject(
      {
        kind: "invalid-response",
      },
    )
  })
})

describe("score", () => {
  test("stores a rating as a boolean score on the trace, with one id per trace", async () => {
    const bodies: Array<Record<string, unknown>> = []
    const headers: Array<string | null> = []
    const host = serve(async (request) => {
      if (new URL(request.url).pathname !== "/api/public/scores") return new Response("no", { status: 404 })
      headers.push(request.headers.get("authorization"))
      bodies.push((await request.json()) as Record<string, unknown>)
      return Response.json({ id: "x" })
    })
    const client = api({ host, environment: "work" })
    await Effect.runPromise(client.score({ traceId: "t1", rating: "good" }))
    await Effect.runPromise(client.score({ traceId: "t1", rating: "bad" }))
    expect(headers).toEqual([basic, basic])
    expect(bodies).toEqual([
      {
        id: "opencode-feedback-t1",
        traceId: "t1",
        name: "user-feedback",
        dataType: "BOOLEAN",
        value: 1,
        environment: "work",
      },
      {
        id: "opencode-feedback-t1",
        traceId: "t1",
        name: "user-feedback",
        dataType: "BOOLEAN",
        value: 0,
        environment: "work",
      },
    ])
  })

  test("uses the configured address and fails like the other calls", async () => {
    const host = serve((request) =>
      new URL(request.url).pathname === "/lf/rate" ? Response.json({ id: "x" }) : new Response("no", { status: 401 }),
    )
    await Effect.runPromise(
      api({ host: `${host}/lf`, endpoints: { scores: "/rate" } }).score({ traceId: "t", rating: "good" }),
    )
    expect(await run(api({ host }).score({ traceId: "t", rating: "good" }))).toMatchObject({ kind: "unauthorized" })
  })

  test("finds every trace of a session across pages, then deletes them in one request", async () => {
    const seen: { query: string; method: string; body?: unknown }[] = []
    const host = serve(async (request) => {
      const url = new URL(request.url)
      if (request.headers.get("authorization") !== basic) return new Response("unauthorized", { status: 401 })
      if (url.pathname === "/api/public/v2/observations") {
        seen.push({ method: request.method, query: url.search })
        return url.searchParams.get("cursor") === null
          ? Response.json({ data: [{ traceId: "t1" }, { traceId: "t2" }, { traceId: "t1" }], meta: { cursor: "c2" } })
          : Response.json({ data: [{ traceId: "t3" }], meta: { cursor: null } })
      }
      if (url.pathname === "/api/public/traces" && request.method === "DELETE") {
        seen.push({ method: "DELETE", query: url.search, body: await request.json() })
        return Response.json({ message: "Traces deleted" })
      }
      return new Response("not found", { status: 404 })
    })
    const client = api({ host })
    const ids = await Effect.runPromise(client.traceIds("ses_1"))
    expect(ids).toEqual(["t1", "t2", "t3"])
    await Effect.runPromise(client.deleteTraces(ids))
    expect(seen.map((call) => call.method)).toEqual(["GET", "GET", "DELETE"])
    expect(new URLSearchParams(seen[0]?.query).get("sessionId")).toBe("ses_1")
    expect(new URLSearchParams(seen[0]?.query).get("fields")).toBe("core")
    expect(seen[2]?.body).toEqual({ traceIds: ["t1", "t2", "t3"] })
  })

  test("deleting no traces sends nothing", async () => {
    const host = serve(() => new Response("unexpected", { status: 500 }))
    await Effect.runPromise(api({ host }).deleteTraces([]))
  })
})
