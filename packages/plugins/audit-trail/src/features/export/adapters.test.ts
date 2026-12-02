import { afterAll, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { otlpSender } from "./adapters.js"

const received: { path: string; headers: Record<string, string>; body: unknown }[] = []
// Stands in for an OpenTelemetry collector.
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url)
    received.push({
      path: url.pathname,
      headers: Object.fromEntries(request.headers.entries()),
      body: await request.json(),
    })
    return new Response(null, { status: url.pathname === "/down/v1/logs" ? 503 : 200 })
  },
})
afterAll(() => server.stop(true))
const base = `http://127.0.0.1:${server.port}`

describe("otlpSender", () => {
  test("posts the request as JSON with the configured headers", async () => {
    const send = otlpSender({ url: `${base}/v1/logs`, headers: { authorization: "Bearer t" }, timeoutMs: 5_000 })
    await Effect.runPromise(send({ resourceLogs: [] }))
    expect(received.at(-1)).toMatchObject({
      path: "/v1/logs",
      headers: { authorization: "Bearer t", "content-type": "application/json" },
      body: { resourceLogs: [] },
    })
  })

  test("fails on an answer other than 2xx", async () => {
    const send = otlpSender({ url: `${base}/down/v1/logs`, headers: {}, timeoutMs: 5_000 })
    const error = await Effect.runPromise(Effect.flip(send({ resourceLogs: [] })))
    expect(error.message).toBe("the collector answered HTTP 503")
  })
})
