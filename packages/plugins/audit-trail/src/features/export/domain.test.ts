import { describe, expect, test } from "bun:test"
import { logsRequest, logsURL, resolveHeaders } from "./domain.js"

const line = {
  time: "2026-12-02T07:17:54.102Z",
  event: "model.response",
  session: "ca1050068bb8b8ad",
  inputTokens: 2000,
  cost: 0.0042,
  hash: "e8a0",
}

describe("logsRequest", () => {
  test("turns each record line into an OTLP log record with every field, the hash included", () => {
    expect(logsRequest([line], { run: "k3x9q2", version: "2.4.3+sdd.1.6.0" })).toEqual({
      resourceLogs: [
        {
          resource: {
            attributes: [
              { key: "service.name", value: { stringValue: "opencode" } },
              { key: "service.version", value: { stringValue: "2.4.3+sdd.1.6.0" } },
              { key: "opencode.audit.run", value: { stringValue: "k3x9q2" } },
            ],
          },
          scopeLogs: [
            {
              scope: { name: "opencode.audit-trail" },
              logRecords: [
                {
                  timeUnixNano: "1796195874102000000",
                  observedTimeUnixNano: "1796195874102000000",
                  severityNumber: 9,
                  severityText: "INFO",
                  body: { stringValue: "model.response" },
                  attributes: [
                    { key: "audit.time", value: { stringValue: "2026-12-02T07:17:54.102Z" } },
                    { key: "audit.event", value: { stringValue: "model.response" } },
                    { key: "audit.session", value: { stringValue: "ca1050068bb8b8ad" } },
                    { key: "audit.inputTokens", value: { intValue: "2000" } },
                    { key: "audit.cost", value: { doubleValue: 0.0042 } },
                    { key: "audit.hash", value: { stringValue: "e8a0" } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })
  })

  test("keeps booleans and leaves out what is not a plain value", () => {
    const record = logsRequest([{ time: line.time, event: "x", hash: "h", ok: true, nested: { a: 1 } }], {
      run: "r",
      version: "v",
    }).resourceLogs[0]?.scopeLogs[0]?.logRecords[0]
    expect(record?.attributes.map((attribute) => attribute.key)).toEqual([
      "audit.time",
      "audit.event",
      "audit.hash",
      "audit.ok",
    ])
    expect(record?.attributes[3]).toEqual({ key: "audit.ok", value: { boolValue: true } })
  })
})

describe("resolveHeaders", () => {
  test("fills {env:NAME} from the environment, so no token is written in the settings", () => {
    expect(
      resolveHeaders({ authorization: "Bearer {env:AUDIT_TOKEN}", "x-tenant": "eu-1" }, { AUDIT_TOKEN: "s3cret" }),
    ).toEqual({ ok: true, headers: { authorization: "Bearer s3cret", "x-tenant": "eu-1" } })
  })

  test("refuses to send a header whose variable is not set", () => {
    expect(resolveHeaders({ authorization: "Bearer {env:AUDIT_TOKEN}" }, {})).toEqual({
      ok: false,
      error: "the export headers name unset variables: AUDIT_TOKEN",
    })
  })
})

describe("logsURL", () => {
  test("adds /v1/logs to an https endpoint, or to http on this machine", () => {
    expect([
      logsURL("https://otel.example.eu"),
      logsURL("https://otel.example.eu/otlp/"),
      logsURL("http://localhost:4318"),
      logsURL("http://127.0.0.1:4318"),
    ]).toEqual([
      "https://otel.example.eu/v1/logs",
      "https://otel.example.eu/otlp/v1/logs",
      "http://localhost:4318/v1/logs",
      "http://127.0.0.1:4318/v1/logs",
    ])
  })

  test("refuses plain http to another machine, and what is not an address", () => {
    expect([logsURL("http://otel.example.eu"), logsURL("collector:4318"), logsURL("not a url")]).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })
})
