import { describe, expect, test } from "bun:test"
import { expiresAt, fresh, requestScope, scopes, selectSource } from "./domain.js"

const workload = {
  AZURE_FEDERATED_TOKEN_FILE: "/var/run/secrets/azure/tokens/azure-identity-token",
  AZURE_CLIENT_ID: "client-1",
  AZURE_TENANT_ID: "tenant-1",
}
const appService = { IDENTITY_ENDPOINT: "http://localhost:42356/msi/token", IDENTITY_HEADER: "secret-header" }

describe("selectSource", () => {
  test("without OPENCODE_AZURE_IDENTITY, uses what the environment describes and signs no model requests", () => {
    expect([selectSource(workload), selectSource(appService), selectSource({})]).toEqual([
      {
        ok: true,
        signsRequests: false,
        source: {
          kind: "workload",
          tenantID: "tenant-1",
          clientID: "client-1",
          tokenFile: workload.AZURE_FEDERATED_TOKEN_FILE,
          authority: "https://login.microsoftonline.com",
        },
      },
      {
        ok: true,
        signsRequests: false,
        source: { kind: "app-service", endpoint: appService.IDENTITY_ENDPOINT, header: "secret-header" },
      },
      { ok: true, signsRequests: false, source: { kind: "cli" } },
    ])
  })

  test("uses the instance metadata service only when managed identity is asked for", () => {
    expect(selectSource({ OPENCODE_AZURE_IDENTITY: "managed", AZURE_CLIENT_ID: "user-assigned" })).toEqual({
      ok: true,
      signsRequests: true,
      source: { kind: "imds", clientID: "user-assigned" },
    })
    expect(selectSource({ OPENCODE_AZURE_IDENTITY: "managed", ...appService })).toMatchObject({
      source: { kind: "app-service" },
      signsRequests: true,
    })
  })

  test("signs model requests when a source is named, except the CLI, which OpenCode's Azure sign-in covers", () => {
    expect(selectSource({ OPENCODE_AZURE_IDENTITY: "workload", ...workload })).toMatchObject({ signsRequests: true })
    expect(selectSource({ OPENCODE_AZURE_IDENTITY: "cli" })).toEqual({
      ok: true,
      signsRequests: false,
      source: { kind: "cli" },
    })
  })

  test("reports a named source the environment does not support, and an unknown name", () => {
    expect(selectSource({ OPENCODE_AZURE_IDENTITY: "workload" })).toEqual({
      ok: false,
      error: "workload identity needs AZURE_FEDERATED_TOKEN_FILE, AZURE_CLIENT_ID and AZURE_TENANT_ID",
    })
    expect(selectSource({ OPENCODE_AZURE_IDENTITY: "certificate" })).toEqual({
      ok: false,
      error: 'OPENCODE_AZURE_IDENTITY must be auto, workload, managed or cli, not "certificate"',
    })
  })

  test("takes a sovereign cloud's authority host", () => {
    expect(selectSource({ ...workload, AZURE_AUTHORITY_HOST: "https://login.microsoftonline.de/" })).toMatchObject({
      source: { authority: "https://login.microsoftonline.de" },
    })
  })
})

describe("requestScope", () => {
  test("is Foundry's for project endpoints and Cognitive Services' otherwise", () => {
    expect([
      requestScope("https://contoso.services.ai.azure.com/anthropic/v1/messages"),
      requestScope("https://contoso.services.ai.azure.com/models/chat/completions"),
      requestScope("https://contoso.openai.azure.com/openai/v1/responses"),
    ]).toEqual([scopes.foundry, scopes.cognitive, scopes.cognitive])
  })
})

describe("expiry", () => {
  const now = Date.parse("2026-12-02T10:00:00Z")

  test("reads expires_on as seconds since the epoch, or expires_in from now", () => {
    expect([
      expiresAt({ access_token: "t", expires_on: "1796205600" }, now),
      expiresAt({ access_token: "t", expires_in: 3599 }, now),
      expiresAt({ access_token: "t" }, now),
    ]).toEqual([1796205600_000, now + 3_599_000, now + 300_000])
  })

  test("reuses a token until five minutes before it expires", () => {
    expect([
      fresh({ value: "t", expiresAt: now + 10 * 60_000 }, now),
      fresh({ value: "t", expiresAt: now + 4 * 60_000 }, now),
      fresh(undefined, now),
    ]).toEqual([true, false, false])
  })
})
