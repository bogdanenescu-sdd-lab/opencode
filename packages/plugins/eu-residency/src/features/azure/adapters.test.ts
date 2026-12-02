import { afterAll, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { azureManagement } from "./adapters.js"

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    if (new URL(request.url).pathname === "/ok")
      return Response.json({
        method: request.method,
        authorization: request.headers.get("authorization"),
        body: request.method === "POST" ? await request.json() : null,
      })
    return new Response("no", { status: 403 })
  },
})
afterAll(() => server.stop(true))

describe("azureManagement", () => {
  const ports = azureManagement({ timeoutMs: 5_000, token: () => Effect.succeed("t") })
  const base = `http://127.0.0.1:${server.port}`

  test("hands out the token of the sign-in it was given", async () => {
    expect(await Effect.runPromise(ports.token())).toBe("t")
  })

  test("sends the token, and a JSON body when there is one", async () => {
    expect(
      await Effect.runPromise(ports.request({ method: "POST", url: `${base}/ok`, token: "t", body: { query: "q" } })),
    ).toEqual({ method: "POST", authorization: "Bearer t", body: { query: "q" } })
    expect(await Effect.runPromise(ports.request({ method: "GET", url: `${base}/ok`, token: "t" }))).toEqual({
      method: "GET",
      authorization: "Bearer t",
      body: null,
    })
  })

  test("fails on a status other than 200, without echoing the URL's query", async () => {
    const error = await Effect.runPromise(
      Effect.flip(ports.request({ method: "GET", url: `${base}/denied?api-version=1`, token: "t" })),
    )
    expect(error.message).toBe("/denied answered HTTP 403")
  })
})
