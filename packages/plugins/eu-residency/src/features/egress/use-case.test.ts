import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import type { EgressRow } from "./domain.js"
import { noteRequest, pruneDays, type EgressStore } from "./use-case.js"

/** The plugin storage in memory. */
function memoryStore(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial))
  const store: EgressStore = {
    get: (key) => Effect.sync(() => data.get(key)),
    set: (key, value: readonly EgressRow[]) => Effect.sync(() => void data.set(key, value)),
    remove: (key) => Effect.sync(() => void data.delete(key)),
    keys: (prefix) => Effect.sync(() => [...data.keys()].filter((key) => key.startsWith(prefix))),
  }
  return { store, data }
}

const at = Date.parse("2026-12-02T09:30:00Z")

describe("noteRequest", () => {
  test("adds requests to their day's record", async () => {
    const memory = memoryStore()
    const request = { providerID: "local", modelID: "model-a", host: "127.0.0.1:8888", at }
    await Effect.runPromise(noteRequest(memory.store, request).pipe(Effect.andThen(noteRequest(memory.store, request))))
    expect(memory.data.get("egress/2026-12-02")).toEqual([
      { providerID: "local", modelID: "model-a", host: "127.0.0.1:8888", count: 2, first: at, last: at },
    ])
  })

  test("starts a day again when what is stored is not a record", async () => {
    const memory = memoryStore({ "egress/2026-12-02": { broken: true } })
    await Effect.runPromise(noteRequest(memory.store, { providerID: "local", modelID: "model-a", host: "h", at }))
    expect(memory.data.get("egress/2026-12-02")).toEqual([
      { providerID: "local", modelID: "model-a", host: "h", count: 1, first: at, last: at },
    ])
  })
})

describe("pruneDays", () => {
  test("removes only the days past the retention period", async () => {
    const memory = memoryStore({ "egress/2026-01-10": [], "egress/2026-11-30": [], "other/2020-01-01": [] })
    expect(await Effect.runPromise(pruneDays(memory.store, at))).toBe(1)
    expect([...memory.data.keys()]).toEqual(["egress/2026-11-30", "other/2020-01-01"])
  })
})
