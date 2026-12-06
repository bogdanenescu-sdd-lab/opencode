import { describe, expect, test } from "bun:test"
import { Effect, Fiber, Logger } from "effect"
import { TestClock } from "effect/testing"
import type { DiscoveredModel } from "../discovery/domain.js"
import type { Endpoint } from "../../shared/settings.js"
import { watchEndpoint } from "./watch.js"

const endpoint: Endpoint = {
  providerID: "local",
  name: "Unsloth Studio",
  baseURL: "http://gpu:8888/v1",
  includeUnloaded: false,
}

const modelA: DiscoveredModel = { id: "model-a", name: "model-a", context: 216832 }
const coder: DiscoveredModel = { id: "coder", name: "coder", context: 32768 }

/**
 * Runs the watch on a virtual clock. Each answer is what the server gives on one attempt, in order, so the test moves
 * time one refresh at a time and reads what was published and logged.
 */
function watch(answers: readonly (readonly DiscoveredModel[] | Error)[]) {
  const published: (readonly DiscoveredModel[])[] = []
  const logs: { level: string; message: unknown }[] = []
  const queue = [...answers]
  const logger = Logger.make(({ logLevel, message }) => {
    logs.push({ level: logLevel, message: Array.isArray(message) ? message[0] : message })
  })
  const run = <A, E>(steps: (next: Effect.Effect<void>) => Effect.Effect<A, E>) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* watchEndpoint({
          endpoint,
          refreshSeconds: 30,
          // The watch builds this Effect once and runs it on every refresh, as with the real `discover`.
          discover: () =>
            Effect.suspend(() => {
              const answer = queue.shift() ?? []
              return answer instanceof Error ? Effect.fail(answer) : Effect.succeed(answer)
            }),
          publish: (models) => Effect.sync(() => void published.push(models)),
        }).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Effect.yieldNow
        const result = yield* steps(TestClock.adjust("30 seconds"))
        yield* Fiber.interrupt(fiber)
        return result
      }).pipe(Effect.provide([TestClock.layer(), Logger.layer([logger])])),
    )
  return { run, published, logs }
}

describe("watchEndpoint", () => {
  test("publishes the first answer, then only answers that changed", async () => {
    const subject = watch([[modelA], [modelA], [modelA, coder]])
    await subject.run((next) =>
      Effect.gen(function* () {
        expect(subject.published).toEqual([[modelA]])
        yield* next
        expect(subject.published).toEqual([[modelA]])
        yield* next
        expect(subject.published).toEqual([[modelA], [modelA, coder]])
      }),
    )
  })

  test("keeps the last models through an outage and reports it once, then its end", async () => {
    const subject = watch([[modelA], new Error("connect ECONNREFUSED"), new Error("connect ECONNREFUSED"), [modelA]])
    await subject.run((next) =>
      Effect.gen(function* () {
        yield* next
        yield* next
        yield* next
      }),
    )
    // The server came back with the same models, so nothing was published again.
    expect(subject.published).toEqual([[modelA]])
    expect(subject.logs).toEqual([
      { level: "Warn", message: "could not list the models of Unsloth Studio" },
      { level: "Info", message: "Unsloth Studio answers again" },
    ])
  })

  test("asks again only after the refresh interval", async () => {
    const subject = watch([[modelA], [coder]])
    await subject.run(() =>
      Effect.gen(function* () {
        yield* TestClock.adjust("29 seconds")
        expect(subject.published).toEqual([[modelA]])
        yield* TestClock.adjust("1 second")
        expect(subject.published).toEqual([[modelA], [coder]])
      }),
    )
  })
})
