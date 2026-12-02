import { afterAll, describe, expect, test } from "bun:test"
import { chmod, mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { requestToken } from "./adapters.js"

const directory = await mkdtemp(path.join(os.tmpdir(), "eu-residency-identity-"))
const seen: { path: string; headers: Record<string, string>; query: Record<string, string>; form?: string }[] = []
// Stands in for Entra ID, the App Service identity endpoint and the instance metadata service.
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url)
    seen.push({
      path: url.pathname,
      headers: Object.fromEntries(request.headers.entries()),
      query: Object.fromEntries(url.searchParams.entries()),
      ...(request.method === "POST" ? { form: await request.text() } : {}),
    })
    if (url.pathname.endsWith("/refuse"))
      return Response.json({ error_description: "AADSTS700016: application not found" }, { status: 400 })
    return Response.json({ access_token: `token-for-${url.pathname}`, expires_in: 3599 })
  },
})
const base = `http://127.0.0.1:${server.port}`
afterAll(async () => {
  server.stop(true)
  await rm(directory, { recursive: true, force: true })
})

const options = { timeoutMs: 5_000 }
const last = () => seen[seen.length - 1]

describe("requestToken", () => {
  test("exchanges a workload identity's federated token at Entra ID", async () => {
    const tokenFile = path.join(directory, "federated-token")
    await writeFile(tokenFile, "eyJ.federated\n")
    const source = { kind: "workload" as const, tenantID: "tenant-1", clientID: "client-1", tokenFile, authority: base }
    expect(await Effect.runPromise(requestToken(source, "https://management.azure.com/.default", options))).toEqual({
      access_token: "token-for-/tenant-1/oauth2/v2.0/token",
      expires_in: 3599,
    })
    expect(Object.fromEntries(new URLSearchParams(last()?.form))).toEqual({
      grant_type: "client_credentials",
      client_id: "client-1",
      scope: "https://management.azure.com/.default",
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: "eyJ.federated",
    })
  })

  test("asks the App Service identity endpoint for the resource, with its header", async () => {
    const source = { kind: "app-service" as const, endpoint: `${base}/msi/token`, header: "h-1", clientID: "ua-1" }
    await Effect.runPromise(requestToken(source, "https://cognitiveservices.azure.com/.default", options))
    expect(last()?.query).toEqual({
      resource: "https://cognitiveservices.azure.com",
      "api-version": "2019-08-01",
      client_id: "ua-1",
    })
    expect(last()?.headers["x-identity-header"]).toBe("h-1")
  })

  test("asks the instance metadata service with the Metadata header", async () => {
    await Effect.runPromise(
      requestToken({ kind: "imds" }, "https://ai.azure.com/.default", {
        ...options,
        imdsEndpoint: `${base}/metadata/identity/oauth2/token`,
      }),
    )
    expect(last()?.query).toEqual({ "api-version": "2018-02-01", resource: "https://ai.azure.com" })
    expect(last()?.headers.metadata).toBe("true")
  })

  test("reports the reason Entra ID gives for a refusal", async () => {
    const source = { kind: "app-service" as const, endpoint: `${base}/refuse`, header: "h" }
    const error = await Effect.runPromise(Effect.flip(requestToken(source, "https://x/.default", options)))
    expect(error.message).toBe("the managed identity endpoint answered HTTP 400: AADSTS700016: application not found")
  })
})

/** A stand-in for the Azure CLI: a script that prints what the real one would, or fails. */
async function fakeAz(name: string, script: string) {
  const file = path.join(directory, name)
  await writeFile(file, `#!/bin/sh\n${script}\n`)
  await chmod(file, 0o755)
  return file
}

// The stand-in is a shell script, which Windows does not run.
describe.skipIf(process.platform === "win32")("requestToken with the Azure CLI", () => {
  const cli = { kind: "cli" as const }

  test("is the token the CLI prints, in Entra's spelling", async () => {
    const azCommand = await fakeAz("az-ok", `echo '{"accessToken":"eyJ.cli","expires_on":1796205600}'`)
    expect(await Effect.runPromise(requestToken(cli, "s", { ...options, azCommand }))).toEqual({
      access_token: "eyJ.cli",
      expires_on: 1796205600,
    })
  })

  test("fails with the CLI's own message when it is not signed in, or prints no token", async () => {
    const signedOut = await fakeAz("az-out", `echo "Please run 'az login' to setup account." >&2; exit 1`)
    const empty = await fakeAz("az-empty", `echo '{}'`)
    const errors = await Promise.all(
      [signedOut, empty].map((azCommand) =>
        Effect.runPromise(Effect.flip(requestToken(cli, "s", { ...options, azCommand }))),
      ),
    )
    expect(errors.map((error) => error.message)).toEqual([
      "az account get-access-token failed: Please run 'az login' to setup account.",
      "az account get-access-token returned no token",
    ])
  })

  test("says the CLI is not installed when it is missing", async () => {
    const error = await Effect.runPromise(
      Effect.flip(requestToken(cli, "s", { ...options, azCommand: path.join(directory, "no-az") })),
    )
    expect(error.message).toBe("the Azure CLI (az) is not installed")
  })
})
