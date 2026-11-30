import { afterEach, describe, expect, test } from "bun:test"
import { Effect, Exit, Scope } from "effect"
import { startPublisher } from "./publisher.js"

const scopes: Scope.Closeable[] = []
afterEach(async () => {
  await Promise.all(scopes.splice(0).map((scope) => Effect.runPromise(Scope.close(scope, Exit.void))))
})

const start = async (interval: string) => {
  const scope = await Effect.runPromise(Scope.make())
  scopes.push(scope)
  const emitted: string[] = []
  const publisher = await Effect.runPromise(
    startPublisher({
      emit: (sessionID) => Effect.sync(() => void emitted.push(sessionID)),
      interval: interval as `${number} millis`,
    }).pipe(Scope.provide(scope)),
  )
  return { publisher, emitted, scope }
}
const until = async (condition: () => boolean) => {
  const deadline = Date.now() + 5_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition not met within 5s")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe("startPublisher", () => {
  test("a burst of marks for a session sends one message", async () => {
    const { publisher, emitted } = await start("30 millis")
    for (let index = 0; index < 20; index++) publisher.mark("ses_1")
    publisher.mark("ses_2")
    expect(publisher.pending()).toBe(2)
    await until(() => emitted.length === 2)
    expect([...emitted].sort()).toEqual(["ses_1", "ses_2"])
    expect(publisher.pending()).toBe(0)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(emitted).toHaveLength(2)
  })

  test("a later change sends another message", async () => {
    const { publisher, emitted } = await start("20 millis")
    publisher.mark("ses_1")
    await until(() => emitted.length === 1)
    publisher.mark("ses_1")
    await until(() => emitted.length === 2)
    expect(emitted).toEqual(["ses_1", "ses_1"])
  })

  test("nothing is sent when nothing changed", async () => {
    const { emitted } = await start("10 millis")
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(emitted).toEqual([])
  })

  test("closing the scope stops it", async () => {
    const { publisher, emitted, scope } = await start("10 millis")
    await Effect.runPromise(Scope.close(scope, Exit.void))
    publisher.mark("ses_1")
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(emitted).toEqual([])
  })
})
