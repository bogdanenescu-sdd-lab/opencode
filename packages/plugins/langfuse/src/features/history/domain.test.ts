import { describe, expect, test } from "bun:test"
import type { Observation } from "../../shared/langfuse-api.js"
import { summaryFromObservations } from "./domain.js"

const base = Date.UTC(2026, 10, 30, 8, 0, 0)
const at = (ms: number) => new Date(base + ms).toISOString()
const observation = (
  id: string,
  overrides: Partial<Observation> & { readonly from?: number; readonly to?: number },
): Observation => ({
  id,
  traceId: "trace-1",
  parentObservationId: null,
  type: "SPAN",
  name: "x",
  level: "DEFAULT",
  startTime: at(overrides.from ?? 0),
  endTime: at(overrides.to ?? 1_000),
  metadata: {},
  usageDetails: {},
  totalCost: null,
  latency: null,
  timeToFirstToken: null,
  ...overrides,
})
const generation = (id: string, parent: string, overrides: Partial<Observation> = {}) =>
  observation(id, {
    parentObservationId: parent,
    type: "GENERATION",
    name: "step 1",
    model: "example-model",
    usageDetails: { input: 1_000, output: 100, total: 1_100, reasoning: 5, cache_read: 40, cache_write: 2 },
    totalCost: 0.5,
    latency: 0.8,
    timeToFirstToken: 0.1,
    ...overrides,
  })
const turn = (id: string, overrides: Partial<Observation> & { readonly from?: number; readonly to?: number } = {}) =>
  observation(id, { type: "AGENT", name: "turn", metadata: { outcome: "succeeded", agent: "build" }, ...overrides })

describe("summaryFromObservations", () => {
  test("reads a turn back: tokens, cost, calls, tools, timing, agent and models", () => {
    const summary = summaryFromObservations("ses_1", [
      turn("t1", { from: 0, to: 4_000 }),
      generation("g1", "t1"),
      generation("g2", "t1", {
        name: "step 2",
        model: "other",
        usageDetails: { input: 200, output: 20 },
        totalCost: null,
        latency: 0.4,
        timeToFirstToken: null,
      }),
      observation("tool1", { parentObservationId: "g1", type: "TOOL", name: "read" }),
    ])
    expect(summary).toMatchObject({
      sessionID: "ses_1",
      running: false,
      source: "history",
      since: base,
      averageFirstTokenMs: 100,
      averageStepMs: 600,
    })
    expect(summary?.turns).toEqual([
      {
        traceId: "trace-1",
        startedAt: base,
        endedAt: base + 4_000,
        outcome: "succeeded",
        durationMs: 4_000,
        agent: "build",
        models: ["example-model", "other"],
        steps: 2,
        toolCalls: 1,
        errors: 0,
        cost: 0.5,
        tokens: { input: 1_200, output: 120, reasoning: 5, cacheRead: 40, cacheWrite: 2 },
        subagent: false,
      },
    ])
    expect(summary?.totals).toMatchObject({ turns: 1, steps: 2, toolCalls: 1, durationMs: 4_000, cost: 0.5 })
  })

  test("lists turns newest first and counts them all in the totals", () => {
    const summary = summaryFromObservations("ses_1", [
      turn("old", { traceId: "a", from: 0, to: 1_000 }),
      turn("new", { traceId: "b", from: 60_000, to: 62_000 }),
    ])
    expect(summary?.turns.map((row) => row.traceId)).toEqual(["b", "a"])
    expect(summary?.totals.turns).toBe(2)
    expect(summary?.since).toBe(base)
  })

  test("a failed or interrupted turn is told by its outcome, or by its level when the outcome is missing", () => {
    const summary = summaryFromObservations("ses_1", [
      turn("f", { traceId: "f", from: 3, metadata: { outcome: "failed" } }),
      turn("i", { traceId: "i", from: 2, metadata: {}, level: "WARNING" }),
      turn("e", { traceId: "e", from: 1, metadata: {}, level: "ERROR" }),
    ])
    expect(summary?.turns.map((row) => row.outcome)).toEqual(["failed", "interrupted", "failed"])
    expect(summary?.totals).toMatchObject({ failedTurns: 2, interruptedTurns: 1 })
  })

  test("counts errors in model calls, tools and compactions", () => {
    const summary = summaryFromObservations("ses_1", [
      turn("t1"),
      generation("g1", "t1", { level: "ERROR" }),
      observation("tool1", { parentObservationId: "g1", type: "TOOL", name: "bash", level: "ERROR" }),
      generation("c1", "t1", { name: "compaction", level: "ERROR", model: "m" }),
    ])
    expect(summary?.turns[0]).toMatchObject({ errors: 3, steps: 1, toolCalls: 1 })
    expect(summary?.totals).toMatchObject({ stepErrors: 1, toolErrors: 1, compactions: 1 })
  })

  test("a subagent's calls belong to the subagent, which is marked, not to the turn that started it", () => {
    const summary = summaryFromObservations("ses_1", [
      turn("t1"),
      generation("g1", "t1"),
      observation("spawn", { parentObservationId: "g1", type: "TOOL", name: "task" }),
      observation("sub", {
        parentObservationId: "spawn",
        type: "AGENT",
        name: "subagent (explore)",
        metadata: { outcome: "succeeded", agent: "explore" },
      }),
      generation("g2", "sub", { model: "small" }),
      generation("g3", "sub", { name: "step 2", model: "small" }),
    ])
    const rows = new Map(summary?.turns.map((row) => [row.subagent, row]))
    expect(rows.get(false)).toMatchObject({ steps: 1, toolCalls: 1, models: ["example-model"] })
    expect(rows.get(true)).toMatchObject({ steps: 2, agent: "explore", models: ["small"] })
  })

  test("is nothing when no observation is a turn, and a broken parent chain does not loop", () => {
    expect(summaryFromObservations("ses_1", [])).toBeUndefined()
    expect(summaryFromObservations("ses_1", [generation("g1", "missing")])).toBeUndefined()
    const loop = [
      observation("a", { parentObservationId: "b", type: "TOOL" }),
      observation("b", { parentObservationId: "a", type: "TOOL" }),
    ]
    expect(summaryFromObservations("ses_1", loop)).toBeUndefined()
  })

  test("keeps a limited list but totals every turn", () => {
    const turns = [1, 2, 3].map((n) => turn(`t${n}`, { traceId: `trace-${n}`, from: n * 1_000, to: n * 1_000 + 500 }))
    const summary = summaryFromObservations("ses_1", turns, { maxTurnsPerSession: 2, maxSessions: 10 })
    expect(summary?.turns.map((row) => row.traceId)).toEqual(["trace-3", "trace-2"])
    expect(summary?.totals.turns).toBe(3)
  })
})
