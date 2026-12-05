import { describe, expect, test } from "bun:test"
import { Effect, Queue, Stream } from "effect"
import type { Endpoint } from "../../shared/settings.js"
import { followConnection } from "./follow.js"

const endpoint = (baseURL: string, apiKey?: string): Endpoint => ({
  providerID: "unsloth",
  name: "Unsloth Studio",
  baseURL,
  ...(apiKey === undefined ? {} : { apiKey }),
  includeUnloaded: false,
})

/**
 * Follows a connection whose endpoint the test sets; `change` stands for a credential event. Records what was applied
 * and which watches started and stopped.
 */
function subject(initial: Endpoint | undefined) {
  const state = { endpoint: initial }
  const applied: (string | undefined)[] = []
  const watching: string[] = []
  const events: string[] = []
  const run = (steps: (change: (next: Endpoint | undefined) => Effect.Effect<void>) => Effect.Effect<void>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const changes = yield* Queue.unbounded<void>()
          yield* followConnection({
            read: Effect.sync(() => state.endpoint),
            changes: Stream.fromQueue(changes),
            apply: (next) => Effect.sync(() => void applied.push(next?.baseURL)),
            watch: (next) =>
              Effect.sync(() => {
                watching.push(next.baseURL)
                events.push(`start ${next.baseURL}`)
              }).pipe(
                Effect.andThen(Effect.never),
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    watching.splice(watching.indexOf(next.baseURL), 1)
                    events.push(`stop ${next.baseURL}`)
                  }),
                ),
              ),
          })
          yield* settle
          yield* steps((next) =>
            Effect.gen(function* () {
              state.endpoint = next
              yield* Queue.offer(changes, undefined)
              yield* settle
            }),
          )
        }),
      ),
    )
  return { run, applied, watching, events }
}

// The follower and its watches run on their own fibers; a few turns let them reach their next wait.
const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 10; turn++) yield* Effect.yieldNow
})

describe("followConnection", () => {
  test("watches the connected endpoint from the start", async () => {
    const follow = subject(endpoint("http://desk:8888/v1"))
    await follow.run(() => Effect.void)
    expect(follow.applied).toEqual(["http://desk:8888/v1"])
    expect(follow.events).toEqual(["start http://desk:8888/v1", "stop http://desk:8888/v1"])
  })

  test("a switch to another installation stops the old watch before the new one starts", async () => {
    const follow = subject(endpoint("http://desk:8888/v1"))
    await follow.run((change) =>
      Effect.gen(function* () {
        yield* change(endpoint("http://gpu-box:8888/v1"))
        expect(follow.watching).toEqual(["http://gpu-box:8888/v1"])
      }),
    )
    expect(follow.applied).toEqual(["http://desk:8888/v1", "http://gpu-box:8888/v1"])
    expect(follow.events.slice(0, 3)).toEqual([
      "start http://desk:8888/v1",
      "stop http://desk:8888/v1",
      "start http://gpu-box:8888/v1",
    ])
  })

  test("a new key for the same address is a new endpoint; an unrelated change is not", async () => {
    const follow = subject(endpoint("http://desk:8888/v1", "sk-1"))
    await follow.run((change) =>
      Effect.gen(function* () {
        yield* change(endpoint("http://desk:8888/v1", "sk-1"))
        expect(follow.applied).toHaveLength(1)
        yield* change(endpoint("http://desk:8888/v1", "sk-2"))
        expect(follow.applied).toHaveLength(2)
      }),
    )
  })

  test("removing the last connection stops watching", async () => {
    const follow = subject(endpoint("http://desk:8888/v1"))
    await follow.run((change) =>
      Effect.gen(function* () {
        yield* change(undefined)
        expect(follow.watching).toEqual([])
      }),
    )
    expect(follow.applied).toEqual(["http://desk:8888/v1", undefined])
  })

  test("with no connection nothing is watched until one is made", async () => {
    const follow = subject(undefined)
    await follow.run((change) =>
      Effect.gen(function* () {
        expect(follow.watching).toEqual([])
        yield* change(endpoint("http://gpu-box:8888/v1"))
        expect(follow.watching).toEqual(["http://gpu-box:8888/v1"])
      }),
    )
    expect(follow.applied).toEqual([undefined, "http://gpu-box:8888/v1"])
  })
})
