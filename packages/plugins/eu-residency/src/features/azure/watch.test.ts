import { describe, expect, test } from "bun:test"
import { Effect, Fiber, Logger } from "effect"
import { TestClock } from "effect/testing"
import type { AzureInventory, AzureLookup } from "./domain.js"
import { watchAzure } from "./watch.js"

const account = "/subscriptions/s/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/contoso-eu"

/** Each check answers with the next inventory, or fails with the next error, on a virtual clock. */
function watch(answers: readonly (AzureInventory | Error)[]) {
  const lookups = new Map<string, AzureLookup>([["contoso-eu", { status: "pending" }]])
  const queue = [...answers]
  const reloads = { count: 0 }
  const current: { answer: AzureInventory | Error | undefined } = { answer: undefined }
  const run = (steps: (next: Effect.Effect<void>) => Effect.Effect<void>) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* watchAzure({
          resource: "contoso-eu",
          lookups,
          changed: Effect.sync(() => void reloads.count++),
          ports: {
            // A check starts with the token, so that is where the next answer is taken.
            token: () =>
              Effect.suspend(() => {
                current.answer = queue.shift() ?? current.answer
                return current.answer instanceof Error ? Effect.fail(current.answer) : Effect.succeed("token")
              }),
            request: (input) =>
              Effect.suspend((): Effect.Effect<unknown> => {
                const inventory = current.answer as AzureInventory
                if (input.method === "POST")
                  return Effect.succeed({ data: [{ id: account, location: inventory.location }] })
                return Effect.succeed({
                  value: inventory.deployments.map((item) => ({ name: item.name, sku: { name: item.type } })),
                })
              }),
          },
        }).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Effect.yieldNow
        yield* steps(TestClock.adjust("10 minutes"))
        yield* Fiber.interrupt(fiber)
      }).pipe(Effect.provide([TestClock.layer(), Logger.layer([])])),
    )
  return { run, lookups, reloads }
}

const sweden: AzureInventory = { location: "swedencentral", deployments: [{ name: "model-a", type: "DataZoneStandard" }] }
const moved: AzureInventory = { location: "eastus", deployments: [{ name: "model-a", type: "DataZoneStandard" }] }

describe("watchAzure", () => {
  test("records the first answer and reloads the models, then reloads again only when the answer changes", async () => {
    const subject = watch([sweden, sweden, moved])
    await subject.run((next) =>
      Effect.gen(function* () {
        expect(subject.lookups.get("contoso-eu")).toEqual({ status: "found", inventory: sweden })
        expect(subject.reloads.count).toBe(1)
        yield* next
        expect(subject.reloads.count).toBe(1)
        yield* next
        expect(subject.lookups.get("contoso-eu")).toEqual({ status: "found", inventory: moved })
        expect(subject.reloads.count).toBe(2)
      }),
    )
  })

  test("replaces an earlier answer with the failure, so nothing stays offered on an old check", async () => {
    const subject = watch([sweden, new Error("az is not signed in")])
    await subject.run((next) =>
      Effect.gen(function* () {
        yield* next
        expect(subject.lookups.get("contoso-eu")).toEqual({ status: "failed", error: "az is not signed in" })
        expect(subject.reloads.count).toBe(2)
      }),
    )
  })

  test("checks again only after the refresh interval", async () => {
    const subject = watch([sweden, moved])
    await subject.run(() =>
      Effect.gen(function* () {
        yield* TestClock.adjust("9 minutes")
        expect(subject.reloads.count).toBe(1)
        yield* TestClock.adjust("1 minute")
        expect(subject.reloads.count).toBe(2)
      }),
    )
  })
})
