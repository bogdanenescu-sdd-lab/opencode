import { Effect, Fiber } from "effect"
import type { MonitorRegistry } from "../../shared/registry.js"

export const stopMonitor = Effect.fn("Monitor.stop")(function* (
  registry: MonitorRegistry,
  input: { readonly sessionID: string; readonly monitorID: string },
) {
  const running = registry.get(input.monitorID)
  // A session can only stop its own monitors.
  if (running === undefined || running.sessionID !== input.sessionID)
    return `There is no running monitor ${input.monitorID} in this session. It may have stopped already.`
  yield* Fiber.interrupt(running.fiber)
  return `Stopped monitor ${input.monitorID}.`
})
