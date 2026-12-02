import { afterEach, describe, expect, test } from "bun:test"
import { Effect, Exit, Scope } from "effect"
import { LangfuseError } from "../../shared/langfuse-api.js"
import { startExporter, type Exporter } from "./exporter.js"
import type { OtlpSpan } from "./otlp.js"
import type { TraceSink } from "./ports.js"

// The sink is the exporter's port to Langfuse, so these tests script its answers. The real HTTP adapter is tested in
// adapters.test.ts.
const refusal = (kind: LangfuseError["kind"], status?: number) =>
  new LangfuseError({ kind, message: `${kind} ${status ?? ""}`.trim(), ...(status === undefined ? {} : { status }) })

const spans = (prefix: string, count: number): OtlpSpan[] =>
  Array.from({ length: count }, (_, index) => ({
    traceId: "t",
    spanId: `${prefix}${index}`,
    name: `${prefix}${index}`,
    kind: 1 as const,
    startTimeUnixNano: "1",
    endTimeUnixNano: "2",
    attributes: [],
    status: { code: 1 as const },
  }))

const scripted = (answers: ReadonlyArray<LangfuseError | undefined>) => {
  const record = { attempts: 0, bodies: [] as unknown[] }
  const remaining = [...answers]
  const sink: TraceSink = {
    send: (body) =>
      Effect.suspend(() => {
        record.attempts++
        const answer = remaining.shift()
        if (answer !== undefined) return Effect.fail(answer)
        record.bodies.push(body)
        return Effect.void
      }),
  }
  return { sink, record }
}
const sentNames = (bodies: unknown[]) =>
  bodies.flatMap((body) =>
    JSON.parse(JSON.stringify(body)).resourceSpans.flatMap(
      (resource: { scopeSpans: Array<{ spans: Array<{ name: string }> }> }) =>
        resource.scopeSpans.flatMap((scope) => scope.spans.map((span) => span.name)),
    ),
  )

const scopes: Scope.Closeable[] = []
afterEach(async () => {
  await Promise.all(scopes.splice(0).map((scope) => Effect.runPromise(Scope.close(scope, Exit.void))))
})

const start = async (sink: TraceSink, options: Partial<Parameters<typeof startExporter>[0]> = {}) => {
  const scope = await Effect.runPromise(Scope.make())
  scopes.push(scope)
  const exporter = await Effect.runPromise(
    startExporter({
      sink,
      release: "2.4.3",
      interval: "10 millis",
      backoffMax: "40 millis",
      maxBatchSpans: 100,
      maxQueuedSpans: 1_000,
      shutdownTimeout: "2 seconds",
      now: () => 123,
      ...options,
    }).pipe(Scope.provide(scope)),
  )
  return { exporter, scope }
}
const add = (exporter: Exporter, group: OtlpSpan[]) => Effect.runPromise(exporter.enqueue(group))
const until = async (condition: () => boolean) => {
  const deadline = Date.now() + 5_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition not met within 5s")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe("startExporter", () => {
  test("sends queued turns together, with the service and version", async () => {
    const { sink, record } = scripted([])
    const { exporter } = await start(sink)
    await add(exporter, spans("a", 2))
    await add(exporter, spans("b", 1))
    await until(() => exporter.stats().sentSpans === 3)
    expect(sentNames(record.bodies)).toEqual(["a0", "a1", "b0"])
    expect(JSON.parse(JSON.stringify(record.bodies[0])).resourceSpans[0].resource.attributes[1]).toEqual({
      key: "service.version",
      value: { stringValue: "2.4.3" },
    })
    expect(exporter.stats()).toMatchObject({
      queuedSpans: 0,
      sentSpans: 3,
      droppedSpans: 0,
      failedSpans: 0,
      lastSuccessAt: 123,
    })
  })

  test("keeps a turn whole and splits batches between turns", async () => {
    const { sink, record } = scripted([])
    const { exporter } = await start(sink, { maxBatchSpans: 3, interval: "50 millis" })
    await add(exporter, spans("a", 2))
    await add(exporter, spans("b", 2))
    await add(exporter, spans("c", 5))
    await until(() => exporter.stats().sentSpans === 9)
    expect(record.bodies.map((body) => sentNames([body]))).toEqual([
      ["a0", "a1"],
      ["b0", "b1"],
      ["c0", "c1", "c2", "c3", "c4"],
    ])
  })

  test("retries an outage with a growing delay and keeps order", async () => {
    const { sink, record } = scripted([refusal("unreachable"), refusal("rejected", 503), refusal("rejected", 429)])
    const { exporter } = await start(sink)
    await add(exporter, spans("a", 2))
    await until(() => exporter.stats().sentSpans === 2)
    await add(exporter, spans("b", 1))
    await until(() => exporter.stats().sentSpans === 3)
    expect(record.attempts).toBe(5)
    expect(sentNames(record.bodies)).toEqual(["a0", "a1", "b0"])
    expect(exporter.stats()).toMatchObject({ retries: 3, failedSpans: 0, droppedSpans: 0 })
    expect(exporter.stats().lastError).toBeUndefined()
  })

  test("drops a batch Langfuse refuses for good, and carries on", async () => {
    const { sink, record } = scripted([refusal("unauthorized", 401), refusal("rejected", 400)])
    const { exporter } = await start(sink)
    await add(exporter, spans("a", 2))
    await until(() => exporter.stats().failedSpans === 2)
    await add(exporter, spans("b", 3))
    await until(() => exporter.stats().failedSpans === 5)
    await add(exporter, spans("c", 1))
    await until(() => exporter.stats().sentSpans === 1)
    expect(sentNames(record.bodies)).toEqual(["c0"])
    expect(exporter.stats()).toMatchObject({ retries: 0, droppedSpans: 0 })
  })

  test("a full queue drops the oldest turns while Langfuse is unreachable, then sends the rest", async () => {
    const unreachable = Array.from({ length: 1_000 }, () => refusal("unreachable"))
    const { sink, record } = scripted(unreachable)
    const { exporter } = await start(sink, { maxQueuedSpans: 5, interval: "1 hour", backoffMax: "1 hour" })
    await add(exporter, spans("a", 3))
    await add(exporter, spans("b", 3))
    await add(exporter, spans("c", 3))
    expect(exporter.stats()).toMatchObject({ queuedSpans: 3, droppedSpans: 6 })
    expect(record.bodies).toEqual([])
  })

  test("a single turn larger than the queue is kept rather than dropped", async () => {
    const { sink } = scripted([])
    const { exporter } = await start(sink, { maxQueuedSpans: 2, interval: "1 hour" })
    await add(exporter, spans("big", 5))
    expect(exporter.stats()).toMatchObject({ queuedSpans: 5, droppedSpans: 0 })
  })

  test("ignores an empty turn", async () => {
    const { sink, record } = scripted([])
    const { exporter } = await start(sink)
    await add(exporter, [])
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(record.attempts).toBe(0)
  })

  test("closing the scope sends what is still queued", async () => {
    const { sink, record } = scripted([])
    const { exporter, scope } = await start(sink, { interval: "1 hour" })
    await add(exporter, spans("a", 2))
    expect(record.attempts).toBe(0)
    await Effect.runPromise(Scope.close(scope, Exit.void))
    expect(sentNames(record.bodies)).toEqual(["a0", "a1"])
    expect(exporter.stats().queuedSpans).toBe(0)
  })

  test("closing the scope does not hang when Langfuse is unreachable", async () => {
    const { sink } = scripted(Array.from({ length: 10 }, () => refusal("unreachable")))
    const { exporter, scope } = await start(sink, { interval: "1 hour" })
    await add(exporter, spans("a", 2))
    const closed = Date.now()
    await Effect.runPromise(Scope.close(scope, Exit.void))
    expect(Date.now() - closed).toBeLessThan(2_000)
    expect(exporter.stats()).toMatchObject({ queuedSpans: 2, retries: 1 })
  })

  test("drops the queued and later turns of a deleted session, keeping the rest", async () => {
    // Langfuse is down at first, so turns wait in the queue.
    const { sink, record } = scripted([refusal("unreachable"), refusal("unreachable")])
    const { exporter } = await start(sink, { interval: "30 millis" })
    const of = (prefix: string, key: string, sessionID: string) =>
      spans(prefix, 2).map((span, index) =>
        index === 0 ? { ...span, attributes: [{ key, value: { stringValue: sessionID } }] } : span,
      )
    await add(exporter, of("kept", "langfuse.session.id", "ses_other"))
    await add(exporter, of("own", "langfuse.session.id", "ses_gone"))
    await add(exporter, of("subagent", "langfuse.observation.metadata.session_id", "ses_gone"))
    expect(await Effect.runPromise(exporter.discard("ses_gone"))).toBe(4)
    await add(exporter, of("late", "langfuse.session.id", "ses_gone"))
    await until(() => exporter.stats().sentSpans === 2)
    expect(sentNames(record.bodies)).toEqual(["kept0", "kept1"])
    expect(exporter.stats().queuedSpans).toBe(0)
  })

  test("a batch in flight when its session is deleted is not retried", async () => {
    const gate = Promise.withResolvers<void>()
    const record = { attempts: 0, bodies: [] as unknown[] }
    const sink: TraceSink = {
      send: (body) =>
        Effect.promise(() => gate.promise).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              record.attempts++
              if (record.attempts === 1) return Effect.fail(refusal("unreachable"))
              record.bodies.push(body)
              return Effect.void
            }),
          ),
        ),
    }
    const { exporter } = await start(sink, { interval: "20 millis" })
    const gone = spans("gone", 2).map((span) => ({
      ...span,
      attributes: [{ key: "langfuse.session.id", value: { stringValue: "ses_gone" } }],
    }))
    await add(exporter, gone)
    await add(exporter, spans("kept", 1))
    await until(() => exporter.stats().queuedSpans === 0)
    // The batch is now being sent; the session is deleted, then the send fails.
    expect(await Effect.runPromise(exporter.discard("ses_gone"))).toBe(0)
    gate.resolve()
    await until(() => exporter.stats().sentSpans === 1)
    expect(sentNames(record.bodies)).toEqual(["kept0"])
  })
})
