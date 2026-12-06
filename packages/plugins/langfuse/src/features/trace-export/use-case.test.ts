import { describe, expect, test } from "bun:test"
import { Effect, Fiber, Stream } from "effect"
import { createTracker, type Ids, type TraceEvent } from "../../shared/turns.js"
import type { OtlpSpan } from "./otlp.js"
import { sharedIds } from "./adapters.js"
import { turnSpans } from "./otlp.js"
import { closeOpenTurns, exportTraces, joinSenders, type Senders } from "./use-case.js"

const ids: Ids = {
  trace: () => "t".repeat(32),
  span: (() => {
    const state = { n: 0 }
    return () => `span-${++state.n}`
  })(),
}
const context = { environment: "opencode", release: "2.4.3" }
const turn: TraceEvent[] = [
  { type: "turn.started", sessionID: "ses_1", at: 1 },
  {
    type: "step.started",
    sessionID: "ses_1",
    at: 2,
    messageID: "m1",
    agent: "build",
    provider: "lmstudio",
    model: "model-a",
    startedAt: 2,
  },
  { type: "turn.ended", sessionID: "ses_1", at: 3, outcome: "succeeded" },
]

const run = (subscribe: () => Stream.Stream<TraceEvent, unknown>) => {
  const queued: ReadonlyArray<OtlpSpan>[] = []
  const exporter = { enqueue: (spans: ReadonlyArray<OtlpSpan>) => Effect.sync(() => void queued.push(spans)) }
  const fiber = Effect.runFork(
    exportTraces({
      subscribe,
      tracker: createTracker(ids),
      exporter,
      context,
      retryDelay: "5 millis",
      observe: () => {},
    }),
  )
  return { queued, stop: () => Effect.runPromise(Fiber.interrupt(fiber)) }
}
const until = async (condition: () => boolean) => {
  const deadline = Date.now() + 5_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition not met within 5s")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe("exportTraces", () => {
  test("queues the spans of each finished turn", async () => {
    const calls = { n: 0 }
    const { queued, stop } = run(() => (calls.n++ === 0 ? Stream.fromIterable(turn) : Stream.empty))
    await until(() => queued.length === 1)
    await stop()
    expect(queued[0]?.map((span) => span.name)).toEqual(["turn", "step 1"])
    expect(queued[0]?.[0]?.traceId).toBe("t".repeat(32))
  })

  test("a turn still running queues nothing", async () => {
    const calls = { n: 0 }
    const { queued, stop } = run(() => (calls.n++ === 0 ? Stream.fromIterable(turn.slice(0, 2)) : Stream.empty))
    await until(() => calls.n >= 2)
    await stop()
    expect(queued).toEqual([])
  })

  test("subscribes again after the event stream fails, and keeps what it had learned", async () => {
    const calls = { n: 0 }
    const { queued, stop } = run(() => {
      calls.n++
      if (calls.n === 1)
        return Stream.fromIterable(turn.slice(0, 1)).pipe(Stream.concat(Stream.fail("connection lost")))
      if (calls.n === 2) return Stream.fromIterable(turn.slice(1))
      return Stream.empty
    })
    await until(() => queued.length === 1)
    await stop()
    expect(calls.n).toBeGreaterThanOrEqual(2)
    expect(queued[0]?.map((span) => span.name)).toEqual(["turn", "step 1"])
  })
})

describe("closeOpenTurns", () => {
  test("queues every turn still running as interrupted by the shutdown", async () => {
    const tracker = createTracker(ids)
    tracker.apply({ type: "turn.started", sessionID: "ses_1", at: 1 })
    tracker.apply({ type: "turn.started", sessionID: "ses_2", at: 2 })
    tracker.apply({ type: "turn.ended", sessionID: "ses_2", at: 3, outcome: "succeeded" })
    const queued: ReadonlyArray<OtlpSpan>[] = []
    const exporter = { enqueue: (spans: ReadonlyArray<OtlpSpan>) => Effect.sync(() => void queued.push(spans)) }
    await Effect.runPromise(closeOpenTurns({ tracker, exporter, context, now: () => 99 }))
    expect(queued).toHaveLength(1)
    const root = queued[0]?.[0]
    expect(root?.endTimeUnixNano).toBe("99000000")
    expect(root?.attributes.find((item) => item.key === "langfuse.observation.status_message")?.value).toEqual({
      stringValue: "Interrupted (shutdown)",
    })
    expect(tracker.active()).toBe(0)
  })
})

describe("joinSenders", () => {
  // Two copies of the plugin, as OpenCode runs one per open project, each following every session.
  const copies = () => {
    const senders: Senders = { copies: [], exporters: new Map() }
    const known = new Map<string, string>()
    const copy = (name: string) => {
      const queued: ReadonlyArray<OtlpSpan>[] = []
      const exporter = {
        enqueue: (spans: ReadonlyArray<OtlpSpan>) => Effect.sync(() => void queued.push(spans)),
        stats: () => ({ queuedSpans: 0, sentSpans: queued.length, droppedSpans: 0, failedSpans: 0, retries: 0, name }),
      }
      const tracker = createTracker(sharedIds(known))
      const sender = joinSenders(senders, Symbol(name), exporter)
      const feed = (events: readonly TraceEvent[]) =>
        Effect.runPromise(
          Effect.forEach(events, (event) => {
            const finished = tracker.apply(event)
            return finished === undefined ? Effect.void : sender.enqueue(turnSpans(finished, context))
          }),
        )
      return { queued, sender, tracker, feed }
    }
    return { first: copy("first"), second: copy("second") }
  }

  test("only the oldest copy sends a turn, and both name it alike", async () => {
    const { first, second } = copies()
    await first.feed(turn)
    await second.feed(turn)
    expect(first.queued).toHaveLength(1)
    expect(second.queued).toHaveLength(0)
    expect(second.sender.stats()).toMatchObject({ name: "first", sentSpans: 1 })
  })

  test("when the oldest copy stops, the next oldest sends", async () => {
    const { first, second } = copies()
    first.sender.leave()
    await first.feed(turn)
    await second.feed(turn)
    expect(first.queued).toHaveLength(0)
    expect(second.queued).toHaveLength(1)
  })

  test("copies that share IDs give a turn the same trace and span IDs", async () => {
    const known = new Map<string, string>()
    const spans = (tracker: ReturnType<typeof createTracker>) =>
      turn.flatMap((event) => {
        const finished = tracker.apply(event)
        return finished === undefined ? [] : turnSpans(finished, context)
      })
    const a = spans(createTracker(sharedIds(known)))
    const b = spans(createTracker(sharedIds(known)))
    expect(a.map((span) => [span.traceId, span.spanId])).toEqual(b.map((span) => [span.traceId, span.spanId]))
  })
})
