import type { Fiber } from "effect"

export interface RunningMonitor {
  readonly sessionID: string
  readonly fiber: Fiber.Fiber<unknown, unknown>
}

/** Monitors live in memory only: a restart stops them, and the tool description says so. */
export function monitorRegistry() {
  const running = new Map<string, RunningMonitor>()
  return {
    add: (id: string, monitor: RunningMonitor) => {
      running.set(id, monitor)
    },
    get: (id: string) => running.get(id),
    remove: (id: string) => {
      running.delete(id)
    },
  }
}

export type MonitorRegistry = ReturnType<typeof monitorRegistry>
