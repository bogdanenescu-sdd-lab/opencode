import { describe, expect, test } from "bun:test"
import type { Status, Summary, TurnRow } from "../src/rpc.js"

// The desktop panel's model, as the app loads it: plain CommonJS from gui/.
import { panelModel, settingsRows } from "../gui/model.js"

const start = Date.UTC(2026, 10, 30, 7, 5, 9)
const status = (overrides: Partial<Status> = {}): Status => ({
  state: "connected",
  version: "4.88.0",
  projectId: "p1",
  projectName: "OpenCode",
  host: "http://localhost:3000",
  environment: "opencode",
  captureContent: false,
  delivery: { queuedSpans: 0, sentSpans: 40, droppedSpans: 0, failedSpans: 0, retries: 0 },
  ...overrides,
})
const row = (overrides: Partial<TurnRow> = {}): TurnRow => ({
  traceId: "t1",
  startedAt: start,
  endedAt: start + 4_240,
  outcome: "succeeded",
  durationMs: 4_240,
  agent: "build",
  models: ["example-model"],
  steps: 2,
  toolCalls: 1,
  errors: 0,
  cost: 0,
  tokens: { input: 2_500, output: 52, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  subagent: false,
  url: "http://localhost:3000/project/p1/traces/t1",
  ...overrides,
})
const summary = (overrides: Partial<Summary> = {}): Summary => ({
  sessionID: "ses_1",
  running: false,
  totals: {
    turns: 5,
    steps: 12,
    toolCalls: 9,
    compactions: 0,
    failedTurns: 0,
    interruptedTurns: 0,
    stepErrors: 0,
    toolErrors: 0,
    cost: 0,
    tokens: { input: 12_400, output: 1_100, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    durationMs: 80_000,
  },
  averageFirstTokenMs: 120,
  averageStepMs: 850,
  turns: [row()],
  url: "http://localhost:3000/project/p1/sessions/ses_1",
  since: start - 300_000,
  ...overrides,
})
const model = (input: Partial<Parameters<typeof panelModel>[0]> = {}) =>
  panelModel({
    summary: summary(),
    status: status(),
    unavailable: false,
    now: start + 65_000,
    ...input,
  })

describe("panelModel", () => {
  test("says what the session has used and how the connection is", () => {
    expect(model()).toMatchObject({
      state: "ready",
      connection: { text: "connected, Langfuse 4.88.0", tone: "ok" },
      detail: "http://localhost:3000 · project OpenCode · environment opencode",
      delivery: "sent 40 · queued 0 · dropped 0 · refused 0",
      sessionUrl: "http://localhost:3000/project/p1/sessions/ses_1",
      totals: {
        headline: "5 turns · 12 model calls · 9 tool calls",
        tokens: "12k in · 1.1k out",
        timing: "1m 20s in turns · 120 ms to first token · 850 ms per model call",
        coverage: { source: "live", since: start - 300_000 },
      },
    })
    expect(model().totals?.errors).toBeUndefined()
    expect(model().problem).toBeUndefined()
  })

  test("a turn: its mark, time, how long it took, what it used, and its link", () => {
    expect(model().turns).toEqual([
      {
        key: `t1:${start}`,
        mark: "✓",
        tone: "ok",
        outcome: "Succeeded",
        startedAt: start,
        took: "4.2s",
        facts: "2 calls · 1 tool · 2.6k tokens",
        models: "example-model",
        url: "http://localhost:3000/project/p1/traces/t1",
        traceId: "t1",
        canRate: true,
      },
    ])
  })

  test("a rated turn says how, and a running turn cannot be rated", () => {
    const [rated] = model({ summary: summary({ turns: [row({ rating: "bad" })] }) }).turns
    expect(rated).toMatchObject({ rating: "bad", canRate: true })
    const [running] = model({
      summary: summary({ turns: [row({ outcome: "running", endedAt: undefined, durationMs: 0 })] }),
    }).turns
    expect(running?.canRate).toBe(false)
  })

  test("a running turn counts up from its start", () => {
    const [turn] = model({
      summary: summary({ turns: [row({ outcome: "running", endedAt: undefined, durationMs: 0 })] }),
    }).turns
    expect(turn).toMatchObject({ mark: "▶", outcome: "Running", took: "1m 5s" })
  })

  test("cost appears only when there was one, and errors and subagents are named", () => {
    const [turn] = model({
      summary: summary({ turns: [row({ cost: 0.0042, errors: 2, subagent: true, models: ["a", "b"] })] }),
    }).turns
    expect(turn?.facts).toBe("2 calls · 1 tool · 2.6k tokens · $0.0042 · 2 errors")
    expect(turn?.models).toBe("subagent a, b")
  })

  test("failed and interrupted turns have their own tone", () => {
    const turns = model({
      summary: summary({ turns: [row({ outcome: "failed" }), row({ outcome: "interrupted", traceId: "t2" })] }),
    }).turns
    expect(turns.map((turn) => [turn.mark, turn.tone, turn.outcome])).toEqual([
      ["✗", "error", "Failed"],
      ["⚠", "warning", "Interrupted"],
    ])
  })

  test("errors in the totals are listed, and delivery trouble is called out", () => {
    const result = model({
      summary: summary({
        totals: { ...summary().totals, failedTurns: 1, stepErrors: 2, toolErrors: 1, compactions: 1 },
      }),
      status: status({
        state: "unreachable",
        delivery: { queuedSpans: 7, sentSpans: 0, droppedSpans: 0, failedSpans: 0, retries: 3 },
      }),
    })
    expect(result.totals?.errors).toBe("1 failed turn · 2 model call errors · 1 tool error")
    expect(result.totals?.headline).toContain("1 compaction")
    expect(result.problem).toEqual({ text: "7 spans waiting", tone: "warning" })
    expect(result.connection).toEqual({ text: "can't reach Langfuse", tone: "warning" })
  })

  test("a session with no turns says so, and shows only the connection", () => {
    const result = model({ summary: null })
    expect(result.empty).toBe("No turns have been recorded for this session yet.")
    expect(result.totals).toBeUndefined()
    expect(result.turns).toEqual([])
    expect(result.connection?.tone).toBe("ok")
  })

  test("while the plugin has not answered it is loading, and when it cannot answer it is unavailable", () => {
    expect(model({ summary: undefined, status: undefined })).toEqual({ state: "loading", turns: [] })
    expect(model({ summary: undefined, status: undefined, unavailable: true })).toEqual({
      state: "unavailable",
      turns: [],
    })
  })

  test("when the plugin is off it says why", () => {
    const result = model({
      summary: null,
      status: status({
        state: "disabled",
        message: "Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.",
        host: "",
        environment: "",
        projectName: undefined,
      }),
    })
    expect(result.connection).toEqual({ text: "off", tone: "muted" })
    expect(result.message).toBe("Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.")
    expect(result.detail).toBe("")
  })
})

describe("settingsRows", () => {
  test("lists the connection, what is sent and how delivery is going", () => {
    expect(settingsRows(status())).toEqual([
      { key: "connection", title: "Connection", value: "connected, Langfuse 4.88.0", tone: "ok" },
      { key: "host", title: "Langfuse", value: "http://localhost:3000", tone: "muted" },
      { key: "project", title: "Project", value: "OpenCode", tone: "muted" },
      { key: "environment", title: "Environment", value: "opencode", tone: "muted" },
      { key: "content", title: "Prompts and answers", value: "Not sent", tone: "muted" },
      { key: "delivery", title: "Delivery", value: "sent 40 · queued 0 · dropped 0 · refused 0", tone: "muted" },
    ])
  })

  test("says when prompts and answers are sent, and adds trouble and the last error", () => {
    const rows = settingsRows(
      status({
        state: "unauthorized",
        message: "Langfuse refused the API keys (HTTP 401)",
        captureContent: true,
        delivery: { queuedSpans: 0, sentSpans: 3, droppedSpans: 0, failedSpans: 2, retries: 0, lastError: "refused" },
      }),
    )
    expect(rows.find((item) => item.key === "content")?.value).toBe("Sent to Langfuse")
    expect(rows.find((item) => item.key === "connection")).toMatchObject({ value: "API keys refused", tone: "error" })
    expect(rows.find((item) => item.key === "message")?.value).toBe("Langfuse refused the API keys (HTTP 401)")
    expect(rows.find((item) => item.key === "problem")).toMatchObject({
      value: "2 spans refused by Langfuse",
      tone: "error",
    })
    expect(rows.find((item) => item.key === "last-error")?.value).toBe("refused")
  })

  test("has nothing before the plugin has answered", () => {
    expect(settingsRows(undefined)).toEqual([])
  })
})

describe("history", () => {
  test("a session read back from Langfuse is marked as history, from its oldest turn", () => {
    const totals = model({ summary: summary({ source: "history", since: start }) }).totals
    expect(totals?.coverage).toEqual({ source: "history", since: start })
  })
})
