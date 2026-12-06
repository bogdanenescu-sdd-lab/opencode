import { describe, expect, test } from "bun:test"
import type { CompactionSpan, FinishedTurn, StepSpan, Turn } from "../../shared/turns.js"
import { createSummaries, summaryLimits } from "./domain.js"

const usage = (input: number, output: number) => ({ input, output, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
const step = (index: number, overrides: Partial<StepSpan> = {}): StepSpan => ({
  id: `s${index}`,
  messageID: `m${index}`,
  index,
  agent: "build",
  provider: "lmstudio",
  model: "example-model",
  startedAt: 1_000 * index,
  firstTokenAt: 1_000 * index + 200,
  streamedAt: 1_000 * index + 800,
  endedAt: 1_000 * index + 900,
  finish: "stop",
  usage: usage(100, 20),
  cost: 0.01,
  tools: [],
  ...overrides,
})
const base = (sessionID: string, overrides: Partial<Turn> = {}): Turn => ({
  traceId: `trace-${sessionID}`,
  rootId: "r",
  sessionID,
  startedAt: 0,
  steps: [],
  dropped: 0,
  prompts: [],
  pending: [],
  contentChars: 0,
  compactions: [],
  ...overrides,
})
const finished = (sessionID: string, overrides: Partial<FinishedTurn> = {}): FinishedTurn => ({
  ...base(sessionID),
  endedAt: 5_000,
  outcome: "succeeded",
  ...overrides,
})
const compaction = (overrides: Partial<CompactionSpan> = {}): CompactionSpan => ({
  id: "k",
  reason: "auto",
  startedAt: 0,
  endedAt: 100,
  usage: usage(900, 50),
  cost: 0.02,
  ...overrides,
})

describe("createSummaries", () => {
  test("knows nothing about a session it has not seen", () => {
    expect(createSummaries(0).get("ses_x", undefined, 10)).toBeUndefined()
  })

  test("adds up the turns of a session: steps, tools, tokens, cost, time and failures", () => {
    const summaries = createSummaries(123)
    summaries.record(
      finished("ses_1", {
        endedAt: 4_000,
        steps: [
          step(1, { tools: [{ id: "t1", callID: "c1", name: "read", startedAt: 1, endedAt: 2, status: "ok" }] }),
          step(2, {
            error: { type: "api", status: 500 },
            usage: usage(50, 0),
            cost: 0,
            tools: [
              {
                id: "t2",
                callID: "c2",
                name: "edit",
                startedAt: 1,
                endedAt: 2,
                status: "error",
                error: { type: "tool" },
              },
            ],
          }),
        ],
        compactions: [compaction()],
      }),
    )
    summaries.record(finished("ses_1", { outcome: "failed", endedAt: 1_500, steps: [step(1)] }))
    summaries.record(finished("ses_1", { outcome: "interrupted", endedAt: 500 }))
    const summary = summaries.get("ses_1", undefined, 9_999)
    expect(summary).toMatchObject({
      sessionID: "ses_1",
      running: false,
      since: 123,
      totals: {
        turns: 3,
        steps: 3,
        toolCalls: 2,
        compactions: 1,
        failedTurns: 1,
        interruptedTurns: 1,
        stepErrors: 1,
        toolErrors: 1,
        durationMs: 4_000 + 1_500 + 500,
        tokens: { input: 100 + 50 + 900 + 100, output: 20 + 0 + 50 + 20, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      },
    })
    expect(summary?.totals.cost).toBeCloseTo(0.01 + 0 + 0.02 + 0.01, 10)
  })

  test("the list shows the newest turn first, with its own figures", () => {
    const summaries = createSummaries(0)
    summaries.record(finished("ses_1", { traceId: "old", startedAt: 0, endedAt: 1_000, steps: [step(1)] }))
    summaries.record(
      finished("ses_1", {
        traceId: "new",
        startedAt: 2_000,
        endedAt: 5_000,
        outcome: "failed",
        steps: [step(1, { model: "a" }), step(2, { model: "b" }), step(3, { model: "a" })],
      }),
    )
    const [newest, oldest] = summaries.get("ses_1", undefined, 0)?.turns ?? []
    expect(newest).toMatchObject({
      traceId: "new",
      outcome: "failed",
      durationMs: 3_000,
      steps: 3,
      models: ["a", "b"],
      agent: "build",
      subagent: false,
    })
    expect(oldest).toMatchObject({ traceId: "old", outcome: "succeeded", steps: 1 })
    expect(oldest?.endedAt).toBe(1_000)
  })

  test("a subagent's turn is marked, and points at the trace it belongs to", () => {
    const summaries = createSummaries(0)
    summaries.record(finished("child", { link: { traceId: "parent-trace", spanId: "x", sessionID: "parent" } }))
    expect(summaries.get("child", undefined, 0)?.turns[0]).toMatchObject({ subagent: true, traceId: "parent-trace" })
  })

  test("averages the time to the first token and the time a model call takes", () => {
    const summaries = createSummaries(0)
    summaries.record(
      finished("ses_1", {
        steps: [
          step(1, { startedAt: 0, firstTokenAt: 100, streamedAt: 1_000 }),
          step(2, { startedAt: 0, firstTokenAt: 300, streamedAt: 2_000 }),
          step(3, { startedAt: 0, firstTokenAt: undefined, streamedAt: undefined, endedAt: undefined }),
        ],
      }),
    )
    expect(summaries.get("ses_1", undefined, 0)).toMatchObject({ averageFirstTokenMs: 200, averageStepMs: 1_500 })
    summaries.record(finished("ses_2", { steps: [] }))
    const none = summaries.get("ses_2", undefined, 0)
    expect(none?.averageFirstTokenMs).toBeUndefined()
    expect(none?.averageStepMs).toBeUndefined()
  })

  test("a running turn is counted in the figures as they stand and listed first", () => {
    const summaries = createSummaries(0)
    summaries.record(finished("ses_1", { steps: [step(1)] }))
    const running = base("ses_1", {
      startedAt: 10_000,
      steps: [step(1), step(2, { endedAt: undefined, streamedAt: undefined, usage: undefined, cost: undefined })],
    })
    const summary = summaries.get("ses_1", running, 12_500)
    expect(summary?.running).toBe(true)
    expect(summary?.totals).toMatchObject({ turns: 2, steps: 3, durationMs: 5_000 + 2_500 })
    expect(summary?.turns[0]).toMatchObject({ outcome: "running", durationMs: 2_500, steps: 2 })
    expect(summary?.turns[0]?.endedAt).toBeUndefined()
    expect(summary?.turns[1]?.outcome).toBe("succeeded")
  })

  test("a session seen only through a running turn has a summary", () => {
    const summary = createSummaries(0).get("ses_new", base("ses_new", { startedAt: 100, steps: [step(1)] }), 400)
    expect(summary).toMatchObject({ running: true, totals: { turns: 1, steps: 1 } })
  })

  test("keeps a limited list of turns per session, while the totals keep counting", () => {
    const summaries = createSummaries(0, { ...summaryLimits, maxTurnsPerSession: 2 })
    for (const index of [1, 2, 3, 4]) summaries.record(finished("ses_1", { traceId: `t${index}`, steps: [step(1)] }))
    const summary = summaries.get("ses_1", undefined, 0)
    expect(summary?.turns.map((turn) => turn.traceId)).toEqual(["t4", "t3"])
    expect(summary?.totals).toMatchObject({ turns: 4, steps: 4 })
  })

  test("forgets the longest idle session past the limit", () => {
    const summaries = createSummaries(0, { ...summaryLimits, maxSessions: 2 })
    summaries.record(finished("a"))
    summaries.record(finished("b"))
    summaries.record(finished("a"))
    summaries.record(finished("c"))
    expect(summaries.get("a", undefined, 0)).toBeDefined()
    expect(summaries.get("b", undefined, 0)).toBeUndefined()
    expect(summaries.get("c", undefined, 0)).toBeDefined()
  })

  test("sessions do not share figures", () => {
    const summaries = createSummaries(0)
    summaries.record(finished("a", { steps: [step(1)] }))
    summaries.record(finished("b", { steps: [step(1), step(2)] }))
    expect([summaries.get("a", undefined, 0)?.totals.steps, summaries.get("b", undefined, 0)?.totals.steps]).toEqual([
      1, 2,
    ])
  })
})
