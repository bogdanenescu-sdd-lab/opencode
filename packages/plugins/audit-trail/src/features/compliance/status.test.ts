import { describe, expect, test } from "bun:test"
import { parseSettings } from "../../shared/settings.js"
import { auditStatus } from "./status.js"

const parse = (text: string) => parseSettings("/etc/opencode/audit-trail.jsonc", text, { HOME: "/home/ana" })

describe("auditStatus", () => {
  test("reports the record, its retention, and the collector by host only", () => {
    const status = auditStatus(
      parse(
        '{ "export": { "endpoint": "https://otel.example.eu:4318/v1/logs", "headers": { "authorization": "Bearer s3cret" } } }',
      ),
      "abc",
      true,
    )
    expect(status).toMatchObject({ state: "on", settings: { path: "/etc/opencode/audit-trail.jsonc", sha256: "abc" } })
    expect(status.recipients).toEqual([
      expect.objectContaining({ name: "OpenTelemetry collector at otel.example.eu:4318" }),
    ])
    expect(status.retention).toEqual([{ what: "Audit record files", period: "180 days" }])
    expect(JSON.stringify(status)).not.toContain("s3cret")
  })

  test("a collector whose settings can't be used receives nothing", () => {
    const status = auditStatus(parse('{ "export": { "endpoint": "http://otel.example.eu" } }'), undefined, false)
    expect(status.recipients).toEqual([])
  })

  test("unreadable settings and a missing file are told apart", () => {
    expect(auditStatus(parse("{ nope"), undefined, false)).toMatchObject({
      state: "invalid",
      problem: expect.any(String),
    })
    expect(auditStatus({ status: "off" }, undefined, false).state).toBe("off")
  })
})
