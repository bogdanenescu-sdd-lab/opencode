import { afterAll, describe, expect, test } from "bun:test"
import { chmod, mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { azureCli } from "./adapters.js"

const directory = await mkdtemp(path.join(os.tmpdir(), "eu-residency-az-"))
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
afterAll(async () => {
  server.stop(true)
  await rm(directory, { recursive: true, force: true })
})

/** A stand-in for the Azure CLI: a script that prints what the real one would, or fails. */
async function fakeAz(name: string, script: string) {
  const file = path.join(directory, name)
  await writeFile(file, `#!/bin/sh\n${script}\n`)
  await chmod(file, 0o755)
  return file
}

// The stand-in is a shell script, which Windows does not run.
describe.skipIf(process.platform === "win32")("azureCli token", () => {
  test("is the access token the Azure CLI prints", async () => {
    const command = await fakeAz("az-ok", `echo '{"accessToken":"eyJ.token","expiresOn":"2026-12-02"}'`)
    expect(await Effect.runPromise(azureCli({ timeoutMs: 5_000, command }).token())).toBe("eyJ.token")
  })

  test("fails with the CLI's own message when it is not signed in", async () => {
    const command = await fakeAz("az-signed-out", `echo "Please run 'az login' to setup account." >&2; exit 1`)
    const error = await Effect.runPromise(Effect.flip(azureCli({ timeoutMs: 5_000, command }).token()))
    expect(error.message).toBe("az account get-access-token failed: Please run 'az login' to setup account.")
  })

  test("fails when the CLI prints no token", async () => {
    const command = await fakeAz("az-empty", `echo '{}'`)
    const error = await Effect.runPromise(Effect.flip(azureCli({ timeoutMs: 5_000, command }).token()))
    expect(error.message).toBe("az account get-access-token returned no token")
  })

  test("says to install the CLI when it is missing", async () => {
    const error = await Effect.runPromise(
      Effect.flip(azureCli({ timeoutMs: 5_000, command: path.join(directory, "no-az") }).token()),
    )
    expect(error.message).toBe("the Azure CLI (az) is not installed, so the Azure deployments cannot be checked")
  })
})

describe("azureCli request", () => {
  const ports = azureCli({ timeoutMs: 5_000 })
  const base = `http://127.0.0.1:${server.port}`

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
