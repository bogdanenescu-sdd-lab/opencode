import { describe, expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { Definition, Status, Summary } from "../../rpc.js"
import type { ConnectionStatus } from "../../shared/status.js"
import type { FinishedTurn, StepSpan, Turn } from "../../shared/turns.js"
import { createSummaries } from "./domain.js"
import { summaryHandlers, type HandlerPorts } from "./handlers.js"
import { observe } from "./use-case.js"

const step: StepSpan = {
  id: "s1",
  messageID: "m1",
  index: 1,
  agent: "build",
  provider: "lmstudio",
  model: "example-model",
  startedAt: 100,
  firstTokenAt: 150,
  streamedAt: 400,
  endedAt: 420,
  finish: "stop",
  usage: { input: 100, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  cost: 0,
  tools: [],
}
const turn: FinishedTurn = {
  traceId: "trace-1",
  rootId: "r",
  sessionID: "ses_1",
  startedAt: 0,
  endedAt: 500,
  outcome: "succeeded",
  steps: [step],
  dropped: 0,
  prompts: [],
  pending: [],
  contentChars: 0,
  compactions: [],
}

// A turn that is still running has no end or outcome yet.
const running = (overrides: Partial<Turn> = {}): Turn => ({
  traceId: "trace-live",
  rootId: "r",
  sessionID: "ses_1",
  startedAt: 900,
  steps: [step],
  dropped: 0,
  prompts: [],
  pending: [],
  contentChars: 0,
  compactions: [],
  ...overrides,
})

const connected: ConnectionStatus = { state: "connected", version: "4.88.0", projectId: "p1", projectName: "OpenCode" }
const ports = (overrides: Partial<HandlerPorts> = {}) => {
  const summaries = createSummaries(1)
  summaries.record(turn)
  const active = new Map<string, Turn>()
  const all: HandlerPorts = {
    summary: summaries.get,
    active: (sessionID) => active.get(sessionID),
    history: () => Effect.succeed(undefined),
    rate: () => Effect.succeed(undefined),
    ratingOf: () => undefined,
    connection: () => connected,
    settings: { host: "http://localhost:3000", environment: "opencode", captureContent: false },
    delivery: () => ({
      queuedSpans: 2,
      sentSpans: 40,
      droppedSpans: 0,
      failedSpans: 0,
      retries: 1,
      lastError: "no answer",
      lastSuccessAt: 7,
    }),
    links: () => ({ trace: (id) => `http://lf/traces/${id}`, session: (id) => `http://lf/sessions/${id}` }),
    now: () => 1_000,
    ...overrides,
  }
  return { handlers: summaryHandlers(all), summaries, active }
}

// The answers are checked against the contract's own schemas, which is what the screens decode them with.
const decodeSummary = Schema.decodeUnknownSync(Summary)
const decodeStatus = Schema.decodeUnknownSync(Status)

describe("summary", () => {
  test("answers in the shape of the contract, with links to the trace and the session", async () => {
    const answer = await Effect.runPromise(ports().handlers.summary({ sessionID: "ses_1" }))
    expect(answer).not.toBeNull()
    const summary = decodeSummary(answer)
    expect(summary).toMatchObject({ sessionID: "ses_1", running: false, url: "http://lf/sessions/ses_1" })
    expect(summary.turns[0]).toMatchObject({
      traceId: "trace-1",
      url: "http://lf/traces/trace-1",
      outcome: "succeeded",
    })
    expect(summary.totals.tokens).toEqual({ input: 100, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
    expect(summary.averageFirstTokenMs).toBe(50)
    expect(summary.since).toBe(1)
  })

  test("has no links until the project is known", async () => {
    const answer = await Effect.runPromise(ports({ links: () => undefined }).handlers.summary({ sessionID: "ses_1" }))
    const summary = decodeSummary(answer)
    expect(summary.url).toBeUndefined()
    expect(summary.turns[0]?.url).toBeUndefined()
  })

  test("a session the plugin never saw is read back from Langfuse's history, with links", async () => {
    const asked: string[] = []
    const history = createSummaries(0)
    const answer = await Effect.runPromise(
      ports({
        history: (sessionID) => {
          asked.push(sessionID)
          return Effect.succeed({
            ...history.get("x", running(), 1_000)!,
            sessionID,
            running: false,
            source: "history" as const,
          })
        },
      }).handlers.summary({ sessionID: "ses_old" }),
    )
    const summary = decodeSummary(answer)
    expect(asked).toEqual(["ses_old"])
    expect(summary).toMatchObject({ sessionID: "ses_old", source: "history", url: "http://lf/sessions/ses_old" })
  })

  test("what the plugin counted itself is not replaced by history", async () => {
    const asked: string[] = []
    const answer = await Effect.runPromise(
      ports({ history: (sessionID) => (asked.push(sessionID), Effect.succeed(undefined)) }).handlers.summary({
        sessionID: "ses_1",
      }),
    )
    expect(decodeSummary(answer).source).toBe("live")
    expect(asked).toEqual([])
  })

  test("is null for a session the plugin never saw", async () => {
    expect(await Effect.runPromise(ports().handlers.summary({ sessionID: "ses_unknown" }))).toBeNull()
  })

  test("counts a turn that is running right now", async () => {
    const fixture = ports()
    fixture.active.set("ses_1", running())
    const summary = decodeSummary(await Effect.runPromise(fixture.handlers.summary({ sessionID: "ses_1" })))
    expect(summary.running).toBe(true)
    expect(summary.turns[0]).toMatchObject({ outcome: "running", durationMs: 100 })
  })
})

describe("rate", () => {
  const decode = Schema.decodeUnknownSync(
    Schema.Struct({ ok: Schema.Boolean, message: Schema.optionalKey(Schema.String) }),
  )

  test("rates a turn of the session through the port, and the summary then shows the rating", async () => {
    const rated: Array<[string, string]> = []
    const ratings = new Map<string, "good" | "bad">()
    const { handlers } = ports({
      rate: (traceId, rating) => (
        rated.push([traceId, rating]),
        ratings.set(traceId, rating),
        Effect.succeed(undefined)
      ),
      ratingOf: (traceId) => ratings.get(traceId),
    })
    const answer = await Effect.runPromise(handlers.rate({ sessionID: "ses_1", traceId: "trace-1", rating: "good" }))
    expect(decode(answer)).toEqual({ ok: true })
    expect(rated).toEqual([["trace-1", "good"]])
    expect(decodeSummary(await Effect.runPromise(handlers.summary({ sessionID: "ses_1" }))).turns[0]?.rating).toBe(
      "good",
    )
  })

  test("says what went wrong when Langfuse did not take it", async () => {
    const { handlers } = ports({ rate: () => Effect.succeed("Langfuse did not take the rating: refused") })
    expect(await Effect.runPromise(handlers.rate({ sessionID: "ses_1", traceId: "trace-1", rating: "bad" }))).toEqual({
      ok: false,
      message: "Langfuse did not take the rating: refused",
    })
  })

  test("only rates a turn the session has, never any trace, and never an unknown session", async () => {
    const rated: string[] = []
    const { handlers } = ports({ rate: (traceId) => (rated.push(traceId), Effect.succeed(undefined)) })
    expect(
      await Effect.runPromise(handlers.rate({ sessionID: "ses_1", traceId: "someone-elses", rating: "good" })),
    ).toMatchObject({ ok: false })
    expect(
      await Effect.runPromise(handlers.rate({ sessionID: "ses_unknown", traceId: "trace-1", rating: "good" })),
    ).toMatchObject({ ok: false })
    expect(rated).toEqual([])
  })
})

describe("status", () => {
  const read = (overrides: Partial<HandlerPorts>) =>
    Effect.runPromise(ports(overrides).handlers.status()).then(decodeStatus)

  test("connected: the version, the project and what has been delivered", async () => {
    expect(await read({})).toEqual({
      state: "connected",
      version: "4.88.0",
      projectId: "p1",
      projectName: "OpenCode",
      host: "http://localhost:3000",
      environment: "opencode",
      captureContent: false,
      delivery: {
        queuedSpans: 2,
        sentSpans: 40,
        droppedSpans: 0,
        failedSpans: 0,
        retries: 1,
        lastError: "no answer",
        lastSuccessAt: 7,
      },
    })
  })

  test("says what is wrong in each state", async () => {
    expect(
      await read({ connection: () => ({ state: "unreachable", message: "Cannot reach http://x" }) }),
    ).toMatchObject({
      state: "unreachable",
      message: "Cannot reach http://x",
    })
    expect(await read({ connection: () => ({ state: "unauthorized", message: "refused" }) })).toMatchObject({
      state: "unauthorized",
      message: "refused",
    })
    expect(await read({ connection: () => ({ state: "unexpected", message: "404" }) })).toMatchObject({
      state: "unexpected",
      message: "404",
    })
    expect(await read({ connection: () => ({ state: "connecting" }) })).toMatchObject({ state: "connecting" })
  })

  test("when the plugin is off it says why, with empty figures", async () => {
    const off = await read({
      connection: () => ({
        state: "disabled",
        reason: "Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.",
      }),
      settings: undefined,
      delivery: () => undefined,
    })
    expect(off).toMatchObject({
      state: "disabled",
      message: "Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.",
      host: "",
      captureContent: false,
    })
    expect(off.delivery).toEqual({ queuedSpans: 0, sentSpans: 0, droppedSpans: 0, failedSpans: 0, retries: 0 })
  })
})

describe("the contract", () => {
  test("names the plugin's RPC, its methods and its event", () => {
    expect(Definition.id).toBe("opencode.langfuse")
    expect(Object.keys(Definition.methods)).toEqual(["summary", "status", "rate"])
    expect(Object.keys(Definition.events)).toEqual(["changed"])
  })
})

describe("observe", () => {
  const marks = () => {
    const marked: string[] = []
    return { marked, publisher: { mark: (sessionID: string) => void marked.push(sessionID) } }
  }

  test("marks a session while it has a turn running, and when a turn ends", () => {
    const { marked, publisher } = marks()
    const summaries = createSummaries(0)
    const active = new Set(["ses_1"])
    const tracker = {
      current: (sessionID: string) => (active.has(sessionID) ? running({ sessionID }) : undefined),
    }
    observe(
      { summaries, tracker, publisher },
      { type: "step.streamed", sessionID: "ses_1", at: 1, messageID: "m1" },
      undefined,
    )
    active.clear()
    observe(
      { summaries, tracker, publisher },
      { type: "turn.ended", sessionID: "ses_1", at: 2, outcome: "succeeded" },
      turn,
    )
    expect(marked).toEqual(["ses_1", "ses_1"])
    expect(summaries.get("ses_1", undefined, 0)?.totals.turns).toBe(1)
  })

  test("ignores a session with nothing running and nothing finished", () => {
    const { marked, publisher } = marks()
    observe(
      { summaries: createSummaries(0), tracker: { current: () => undefined }, publisher },
      { type: "session.created", sessionID: "ses_9", at: 1 },
      undefined,
    )
    expect(marked).toEqual([])
  })

  test("a turn closed because a new one started marks the session it belonged to", () => {
    const { marked, publisher } = marks()
    observe(
      {
        summaries: createSummaries(0),
        tracker: { current: (sessionID) => ({ ...turn, sessionID }) satisfies Turn },
        publisher,
      },
      { type: "turn.started", sessionID: "ses_2", at: 1 },
      { ...turn, sessionID: "ses_2" },
    )
    expect(marked).toEqual(["ses_2"])
  })
})
