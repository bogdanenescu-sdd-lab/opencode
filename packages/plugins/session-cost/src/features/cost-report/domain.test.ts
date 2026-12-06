import { describe, expect, test } from "bun:test"
import { buildReport, type UsageRecord } from "./domain.js"

const local = { providerID: "local", id: "model-a" }
const hosted = { providerID: "opencode", id: "big-pickle" }
const tokens = (input: number, output: number, reasoning: number, read: number, write: number) => ({
  input,
  output,
  reasoning,
  cache: { read, write },
})

const records: UsageRecord[] = [
  {
    kind: "assistant",
    subagent: false,
    model: local,
    tokens: tokens(1000, 200, 300, 0, 0),
    created: 1_000,
    finished: 4_000,
  },
  {
    kind: "assistant",
    subagent: false,
    model: local,
    tokens: tokens(50, 100, 0, 1200, 0),
    created: 10_000,
    finished: 12_000,
  },
  {
    kind: "assistant",
    subagent: true,
    model: hosted,
    tokens: tokens(10, 20, 0, 0, 500),
    cost: 0.02,
    created: 5_000,
    finished: 6_000,
  },
  { kind: "compaction", subagent: false, tokens: tokens(400, 50, 0, 0, 0), created: 20_000 },
]

describe("buildReport", () => {
  const report = buildReport({ records, startedAt: 500, subagentSessions: 1 })

  test("adds up each model's requests, tokens and cost, busiest first", () => {
    expect(report.models).toEqual([
      { model: local, requests: 2, tokens: tokens(1050, 300, 300, 1200, 0), cost: 0 },
      { model: hosted, requests: 1, tokens: tokens(10, 20, 0, 0, 500), cost: 0.02 },
      { model: undefined, requests: 1, tokens: tokens(400, 50, 0, 0, 0), cost: 0 },
    ])
    expect(report.total).toEqual({ requests: 4, tokens: tokens(1460, 370, 300, 1200, 500), cost: 0.02 })
  })

  test("sums request time and measures wall time from the first message to the latest activity", () => {
    expect(report.apiMs).toBe(3_000 + 2_000 + 1_000)
    expect(report.wallMs).toBe(20_000 - 500)
  })

  test("reports the cache hit rate over every prompt token", () => {
    expect(report.cacheHitRate).toBeCloseTo(1200 / (1460 + 1200 + 500))
  })

  test("takes the context from the main session's latest request, not a subagent's or a compaction's", () => {
    expect(report.lastPrompt).toEqual({ tokens: 50 + 1200, model: local })
  })

  test("is empty but valid before any request", () => {
    expect(buildReport({ records: [], startedAt: 7, subagentSessions: 0 })).toEqual({
      models: [],
      total: { requests: 0, tokens: tokens(0, 0, 0, 0, 0), cost: 0 },
      apiMs: 0,
      wallMs: 0,
      subagentSessions: 0,
    })
  })
})
