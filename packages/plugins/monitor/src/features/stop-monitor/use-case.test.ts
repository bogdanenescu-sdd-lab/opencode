import { describe, expect, test } from "bun:test"
import { Effect, Fiber } from "effect"
import { monitorRegistry } from "../../shared/registry.js"
import { stopMonitor } from "./use-case.js"

describe("stopMonitor", () => {
  test("interrupts the session's own monitor", async () => {
    const registry = monitorRegistry()
    const fiber = Effect.runFork(Effect.never)
    registry.add("mon_1", { sessionID: "ses_a", fiber })
    const content = await Effect.runPromise(stopMonitor(registry, { sessionID: "ses_a", monitorID: "mon_1" }))
    expect(content).toBe("Stopped monitor mon_1.")
    expect(fiber.pollUnsafe()).toBeDefined()
  })

  test("leaves another session's monitor running", async () => {
    const registry = monitorRegistry()
    const fiber = Effect.runFork(Effect.never)
    registry.add("mon_1", { sessionID: "ses_a", fiber })
    const content = await Effect.runPromise(stopMonitor(registry, { sessionID: "ses_b", monitorID: "mon_1" }))
    expect(content).toContain("no running monitor mon_1")
    expect(fiber.pollUnsafe()).toBeUndefined()
    await Effect.runPromise(Fiber.interrupt(fiber))
  })
})
