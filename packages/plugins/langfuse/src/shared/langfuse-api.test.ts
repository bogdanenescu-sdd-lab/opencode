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
