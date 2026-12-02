import { describe, expect, test } from "bun:test"
import { Effect, Fiber, Logger } from "effect"
import { TestClock } from "effect/testing"
import { makeExporter, queueLimit } from "./use-case.js"

const line = (index: number) => ({ time: "2026-12-02T07:00:00.000Z", event: `e${index}`, hash: `h${index}` })

/** An exporter whose collector answers from a script of outcomes, on a virtual clock. */
function subject(outcomes: ("ok" | "down")[]) {
  const sent: string[][] = []
  const logs: { level: string; message: unknown }[] = []
  const script = [...outcomes]
  const exporter = makeExporter({
    resource: { run: "r", version: "v" },
    intervalSeconds: 5,
    send: (body) =>
      Effect.suspend(() => {
        if ((script.shift() ?? "ok") === "down") return Effect.fail(new Error("the collector answered HTTP 503"))
        const request = body as { resourceLogs: { scopeLogs: { logRecords: { body: { stringValue: string } }[] }[] }[] }
        sent.push(request.resourceLogs[0]?.scopeLogs[0]?.logRecords.map((record) => record.body.stringValue) ?? [])
        return Effect.void
      }),
  })
  const logger = Logger.make(({ logLevel, message }) => {
    logs.push({ level: logLevel, message: Array.isArray(message) ? message[0] : message })
  })
  const run = (steps: Effect.Effect<void>) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* exporter.run.pipe(Effect.forkChild({ startImmediately: true }))
        yield* steps
        yield* Fiber.interrupt(fiber)
      }).pipe(Effect.provide([TestClock.layer(), Logger.layer([logger])])),
    )
  return { exporter, sent, logs, run }
}

describe("makeExporter", () => {
  test("sends queued lines in batches every interval", async () => {
    const s = subject([])
    await s.run(
      Effect.gen(function* () {
        yield* s.exporter.offer([line(1), line(2)])
        yield* TestClock.adjust("5 seconds")
        yield* s.exporter.offer([line(3)])
        yield* TestClock.adjust("5 seconds")
      }),
    )
    expect(s.sent).toEqual([["e1", "e2"], ["e3"]])
    expect(s.exporter.queued()).toBe(0)
  })

  test("keeps lines through an outage, warns once, retries with growing waits, and says when it recovers", async () => {
    const s = subject(["down", "down", "ok"])
    await s.run(
      Effect.gen(function* () {
        yield* s.exporter.offer([line(1)])
        yield* TestClock.adjust("5 seconds")
        expect(s.sent).toEqual([])
        expect(s.exporter.queued()).toBe(1)
        // The first retry waits 5 seconds, the second 10.
        yield* TestClock.adjust("5 seconds")
        expect(s.sent).toEqual([])
        yield* TestClock.adjust("10 seconds")
        expect(s.sent).toEqual([["e1"]])
      }),
    )
    expect(s.logs).toEqual([
      { level: "Warn", message: "could not export the audit trail; retrying" },
      { level: "Info", message: "the audit export reaches its collector again" },
    ])
  })

  test("caps the queue, dropping the oldest lines with an error, since the local record keeps them", async () => {
    const s = subject(["down"])
    await s.run(
      Effect.gen(function* () {
        yield* s.exporter.offer(Array.from({ length: queueLimit + 3 }, (_, index) => line(index)))
      }),
    )
    expect(s.exporter.queued()).toBe(queueLimit)
    expect(s.logs[0]).toEqual({
      level: "Error",
      message: "the audit export queue is full; 3 older lines were not exported",
    })
  })

  test("flushes what is queued on request, and keeps it if the collector is down", async () => {
    const s = subject(["down", "ok"])
    await Effect.runPromise(s.exporter.offer([line(1)]).pipe(Effect.provide(Logger.layer([]))))
    await Effect.runPromise(s.exporter.flush.pipe(Effect.provide(Logger.layer([]))))
    expect(s.exporter.queued()).toBe(1)
    await Effect.runPromise(s.exporter.flush.pipe(Effect.provide(Logger.layer([]))))
    expect(s.sent).toEqual([["e1"]])
  })
})
