import { describe, expect, test } from "bun:test"
import { defaultEndpoints, readCredentials, readSettings, sessionUrl, traceUrl, type Settings } from "./settings.js"

const ok = (options: unknown, env: Record<string, string | undefined> = {}) => {
  const result = readSettings(options, env)
  if (!result.ok) throw new Error(result.errors.join("; "))
  return result.settings
}
const errors = (options: unknown, env: Record<string, string | undefined> = {}) => {
  const result = readSettings(options, env)
  return result.ok ? [] : result.errors
}

describe("readSettings", () => {
  test("defaults to a local Langfuse, no content capture and Langfuse's own paths", () => {
    expect(ok(undefined)).toEqual({
      host: "http://localhost:3000",
      endpoints: {
        traces: "http://localhost:3000/api/public/otel/v1/traces",
        health: "http://localhost:3000/api/public/health",
        projects: "http://localhost:3000/api/public/projects",
        observations: "http://localhost:3000/api/public/v2/observations",
        scores: "http://localhost:3000/api/public/scores",
        deleteTraces: "http://localhost:3000/api/public/traces",
        traceUrl: defaultEndpoints.traceUrl,
        sessionUrl: defaultEndpoints.sessionUrl,
      },
      environment: "opencode",
      captureContent: false,
      contentMaxChars: 10_000,
      eraseWithSession: true,
    })
  })

  test("erasing traces with their session can be turned off", () => {
    expect(ok({ eraseWithSession: false }).eraseWithSession).toBe(false)
    expect(errors({ eraseWithSession: "no" })[0]).toContain("eraseWithSession")
  })

  test("the host comes from the option, then LANGFUSE_HOST, and loses its trailing slash", () => {
    expect(ok({}, { LANGFUSE_HOST: "https://lf.example.com/" }).host).toBe("https://lf.example.com")
    expect(ok({ host: "http://10.0.0.5:3100" }, { LANGFUSE_HOST: "https://ignored.example.com" }).host).toBe(
      "http://10.0.0.5:3100",
    )
    expect(ok({}, { LANGFUSE_HOST: "  " }).host).toBe("http://localhost:3000")
  })

  test("content capture and its size limit can be set", () => {
    expect(ok({ captureContent: true, contentMaxChars: 500 })).toMatchObject({
      captureContent: true,
      contentMaxChars: 500,
    })
  })

  test("endpoint paths are joined to the host, including a sub-path", () => {
    const settings = ok({
      host: "https://example.com/langfuse",
      endpoints: { traces: "/otlp/traces", health: "/status" },
    })
    expect(settings.endpoints.traces).toBe("https://example.com/langfuse/otlp/traces")
    expect(settings.endpoints.health).toBe("https://example.com/langfuse/status")
    expect(settings.endpoints.projects).toBe("https://example.com/langfuse/api/public/projects")
    expect(settings.endpoints.observations).toBe("https://example.com/langfuse/api/public/v2/observations")
  })

  test("an endpoint can be a full URL on another host", () => {
    const settings = ok({ endpoints: { traces: "https://collector.example.com:4318/v1/traces" } })
    expect(settings.endpoints.traces).toBe("https://collector.example.com:4318/v1/traces")
    expect(settings.endpoints.health).toBe("http://localhost:3000/api/public/health")
  })

  test("rejects a bad host, endpoint, environment, trace link and unknown option, naming each", () => {
    expect(errors({ host: "localhost:3000" })[0]).toContain(
      'host must be an http:// or https:// URL, got "localhost:3000"',
    )
    expect(errors({ host: "ftp://example.com" })[0]).toContain("host must be")
    expect(errors({ host: "http://x.com/?a=1" })[0]).toContain("host must be")
    expect(errors({ endpoints: { health: "status" } })).toEqual([
      'endpoints.health must be a path starting with "/" or an http(s) URL, got "status"',
    ])
    expect(errors({ environment: "Prod" })[0]).toContain("environment must be")
    expect(errors({ environment: "langfuse-x" })[0]).toContain("environment must be")
    expect(errors({ endpoints: { traceUrl: "{host}/traces" } })).toEqual([
      'endpoints.traceUrl must contain {traceId}, got "{host}/traces"',
    ])
    expect(errors({ endpoints: { sessionUrl: "{host}/sessions" } })).toEqual([
      'endpoints.sessionUrl must contain {sessionId}, got "{host}/sessions"',
    ])
    expect(errors({ hots: "typo" })[0]).toContain("Expected no excess property")
    expect(errors({ captureContent: "yes" })[0]).toContain("Expected boolean")
    expect(errors({ contentMaxChars: 10 })[0]).toContain("contentMaxChars")
    expect(errors({ contentMaxChars: 1_000_000 })[0]).toContain("contentMaxChars")
    expect(errors({ contentMaxChars: 1.5 })[0]).toContain("contentMaxChars")
  })

  test("reports every problem at once", () => {
    expect(errors({ host: "nope", environment: "Prod" })).toHaveLength(2)
    expect(errors({ environment: "Prod", endpoints: { traces: "x", traceUrl: "y" } })).toHaveLength(3)
  })
})

describe("readCredentials", () => {
  test("needs both keys and ignores blanks", () => {
    expect(readCredentials({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk" })).toEqual({
      publicKey: "pk",
      secretKey: "sk",
    })
    expect(readCredentials({ LANGFUSE_PUBLIC_KEY: "pk" })).toBeUndefined()
    expect(readCredentials({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: " " })).toBeUndefined()
  })
})

describe("traceUrl", () => {
  const settings = (template: string): Settings => ({
    ...ok({ endpoints: { traceUrl: template } }),
    host: "https://lf.example.com",
  })
  test("fills the default and a custom template", () => {
    expect(traceUrl(settings(defaultEndpoints.traceUrl), { projectId: "p1", traceId: "abc" })).toBe(
      "https://lf.example.com/project/p1/traces/abc",
    )
    expect(
      traceUrl(settings("https://ui.example.com/t/{traceId}?p={projectId}"), { projectId: "a b", traceId: "x" }),
    ).toBe("https://ui.example.com/t/x?p=a%20b")
  })
})

describe("sessionUrl", () => {
  test("fills the default and a custom template", () => {
    const base = ok({ host: "https://lf.example.com" })
    expect(sessionUrl(base, { projectId: "p1", sessionId: "ses_abc" })).toBe(
      "https://lf.example.com/project/p1/sessions/ses_abc",
    )
    const custom = ok({
      host: "https://lf.example.com",
      endpoints: { sessionUrl: "https://ui.example.com/s/{sessionId}?p={projectId}" },
    })
    expect(sessionUrl(custom, { projectId: "a b", sessionId: "x" })).toBe("https://ui.example.com/s/x?p=a%20b")
  })
})
