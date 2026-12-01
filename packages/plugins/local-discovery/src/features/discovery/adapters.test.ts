import { afterAll, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { httpDiscovery } from "./adapters.js"

// A real HTTP server on a free port: the adapter is the plugin's only network code.
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === "/v1/models")
      return Response.json({ data: [{ id: "m" }], authorization: request.headers.get("authorization") })
    if (url.pathname === "/slow") return new Promise<Response>(() => {})
    return new Response("no", { status: 401 })
  },
})
afterAll(() => server.stop(true))

const base = `http://127.0.0.1:${server.port}`
const ports = httpDiscovery({ timeoutMs: 200 })

describe("httpDiscovery", () => {
  test("reads JSON, sending the key as a bearer token", async () => {
    expect(await Effect.runPromise(ports.getJson(`${base}/v1/models`, "sk-test"))).toEqual({
      data: [{ id: "m" }],
      authorization: "Bearer sk-test",
    })
  })

  test("sends no authorization without a key", async () => {
    expect(await Effect.runPromise(ports.getJson(`${base}/v1/models`, undefined))).toMatchObject({
      authorization: null,
    })
  })

  test("fails on a status other than 200, naming the URL", async () => {
    const error = await Effect.runPromise(Effect.flip(ports.getJson(`${base}/props`, undefined)))
    expect(error.message).toBe(`${base}/props answered HTTP 401`)
  })

  test("fails when the server does not answer in time", async () => {
    const error = await Effect.runPromise(Effect.flip(ports.getJson(`${base}/slow`, undefined)))
    expect(error.name).toBe("TimeoutError")
  })
})
