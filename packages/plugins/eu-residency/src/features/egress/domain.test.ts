import { describe, expect, test } from "bun:test"
import { dayKey, expired, flagReason, record } from "./domain.js"

const at = Date.parse("2026-12-02T09:30:00Z")

describe("dayKey", () => {
  test("is the UTC day of the request", () => {
    expect([
      dayKey(at),
      dayKey(Date.parse("2026-12-02T23:59:59Z")),
      dayKey(Date.parse("2026-12-03T00:00:00Z")),
    ]).toEqual(["egress/2026-12-02", "egress/2026-12-02", "egress/2026-12-03"])
  })
})

describe("expired", () => {
  test("drops days older than about six months, and keeps the rest and keys it does not recognise", () => {
    const now = Date.parse("2026-12-02T12:00:00Z")
    expect([
      expired("egress/2026-06-01", now),
      expired("egress/2026-11-01", now),
      expired("egress/not-a-day", now),
    ]).toEqual([true, false, false])
  })
})

describe("record", () => {
  const request = { providerID: "mistral", modelID: "mistral-large", host: "api.mistral.ai", at }

  test("counts requests by provider, model and host, keeping the first and latest time", () => {
    const rows = record(record(record([], request), { ...request, at: at + 5_000 }), {
      ...request,
      host: "eu.api.mistral.ai",
    })
    expect(rows).toEqual([
      {
        providerID: "mistral",
        modelID: "mistral-large",
        host: "api.mistral.ai",
        count: 2,
        first: at,
        last: at + 5_000,
      },
      { providerID: "mistral", modelID: "mistral-large", host: "eu.api.mistral.ai", count: 1, first: at, last: at },
    ])
  })

  test("keeps the reason when a request went to a model the policy hides", () => {
    expect(record([], { ...request, flagged: "not in the EU residency policy" })[0]?.flagged).toBe(
      "not in the EU residency policy",
    )
  })
})

describe("flagReason", () => {
  const hidden = [
    { providerID: "anthropic", reason: "not in the EU residency policy" },
    {
      providerID: "amazon-bedrock",
      modelID: "global.claude",
      reason: "the global. inference profile may process outside the EU",
    },
  ]

  test("names the reason for a hidden provider's models or a hidden model", () => {
    expect([
      flagReason(hidden, "anthropic", "claude-opus"),
      flagReason(hidden, "amazon-bedrock", "global.claude"),
      flagReason(hidden, "amazon-bedrock", "eu.claude"),
      flagReason(hidden, "mistral", "mistral-large"),
    ]).toEqual([
      "not in the EU residency policy",
      "the global. inference profile may process outside the EU",
      undefined,
      undefined,
    ])
  })
})
