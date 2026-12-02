import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { tokenCache } from "./use-case.js"

describe("tokenCache", () => {
  test("reuses a token per scope until five minutes before it expires, then asks again", async () => {
    const asked: string[] = []
    const token = tokenCache({ kind: "cli" }, (_source, scope) =>
      Effect.sync(() => {
        asked.push(scope)
        return { access_token: `${scope}#${asked.length}`, expires_in: 3600 }
      }),
    )
    const values = await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* token("a")
        const again = yield* token("a")
        const other = yield* token("b")
        yield* TestClock.adjust("54 minutes")
        const stillCached = yield* token("a")
        yield* TestClock.adjust("2 minutes")
        const renewed = yield* token("a")
        return [first, again, other, stillCached, renewed]
      }).pipe(Effect.provide(TestClock.layer())),
    )
    expect(values).toEqual(["a#1", "a#1", "b#2", "a#1", "a#3"])
  })

  test("fails on an answer without a token", async () => {
    const token = tokenCache({ kind: "cli" }, () => Effect.succeed({ token_type: "Bearer" }))
    const error = await Effect.runPromise(Effect.flip(token("a")))
    expect(error.message).toStartWith("unexpected token answer:")
  })
})
