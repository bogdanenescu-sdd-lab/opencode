import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { LangfuseError } from "../../shared/langfuse-api.js"
import { giveUpMs, nextStep, settleMs } from "./domain.js"
import { processErasures, requestErasure, type ErasureStore } from "./use-case.js"

const minute = 60_000

/** The plugin's storage, in memory. */
function memoryStore() {
  const entries = new Map<string, unknown>()
  const store: ErasureStore = {
    get: (key) => Effect.sync(() => entries.get(key)),
    set: (key, value) => Effect.sync(() => void entries.set(key, value)),
    remove: (key) => Effect.sync(() => void entries.delete(key)),
    keys: (prefix) => Effect.sync(() => [...entries.keys()].filter((key) => key.startsWith(prefix))),
  }
  return { store, entries }
}

/** A Langfuse holding traces by session, recording deletions; it can be made unreachable. */
function langfuse(traces: Record<string, string[]>) {
  const state = { down: false, deleted: [] as string[][] }
  const unreachable = new LangfuseError({ kind: "unreachable", message: "Cannot reach http://lf" })
  const api = {
    traceIds: (sessionId: string) =>
      state.down ? Effect.fail(unreachable) : Effect.sync(() => [...(traces[sessionId] ?? [])]),
    deleteTraces: (ids: ReadonlyArray<string>) =>
      state.down
        ? Effect.fail(unreachable)
        : Effect.sync(() => {
            state.deleted.push([...ids])
            for (const session of Object.keys(traces))
              traces[session] = (traces[session] ?? []).filter((id) => !ids.includes(id))
          }),
  }
  return { api, state, traces }
}

describe("nextStep", () => {
  test("deletes what is found, and is done only after a quiet period without a break", () => {
    const pending = { requested: 0 }
    expect(nextStep(pending, ["t1"], minute)).toEqual({ kind: "delete", traceIds: ["t1"], pending: { requested: 0 } })
    expect(nextStep(pending, [], 2 * minute)).toEqual({
      kind: "wait",
      pending: { requested: 0, clearSince: 2 * minute },
    })
    expect(nextStep({ requested: 0, clearSince: 2 * minute }, [], 2 * minute + settleMs - 1).kind).toBe("wait")
    expect(nextStep({ requested: 0, clearSince: 2 * minute }, [], 2 * minute + settleMs)).toEqual({ kind: "done" })
  })

  test("traces found again restart the quiet period", () => {
    expect(nextStep({ requested: 0, clearSince: minute }, ["late"], 9 * minute)).toEqual({
      kind: "delete",
      traceIds: ["late"],
      pending: { requested: 0 },
    })
  })
})

describe("erasure", () => {
  test("a request is recorded once, keeping the first time", async () => {
    const memory = memoryStore()
    await Effect.runPromise(requestErasure(memory.store, "ses_1", 100))
    await Effect.runPromise(requestErasure(memory.store, "ses_1", 999))
    expect([...memory.entries]).toEqual([["erasure/ses_1", { requested: 100 }]])
  })

  test("deletes a session's traces, keeps deleting any that arrive late, then closes the erasure", async () => {
    const memory = memoryStore()
    const remote = langfuse({ ses_1: ["t1", "t2"], ses_2: ["t3"] })
    await Effect.runPromise(requestErasure(memory.store, "ses_1", 0))
    const at = (time: number) => Effect.runPromise(processErasures(memory.store, remote.api, time))

    expect(await at(minute)).toEqual({ completed: [], deleted: 2, failed: [], abandoned: [] })
    expect(remote.state.deleted).toEqual([["t1", "t2"]])
    expect((await at(2 * minute)).deleted).toBe(0)
    expect(memory.entries.get("erasure/ses_1")).toEqual({ requested: 0, clearSince: 2 * minute })

    // A turn sent just before the deletion shows up in Langfuse afterwards, which restarts the quiet period.
    remote.traces.ses_1 = ["t9"]
    expect((await at(9 * minute)).deleted).toBe(1)
    expect((await at(10 * minute)).completed).toEqual([])
    expect((await at(10 * minute + settleMs - 1)).completed).toEqual([])
    expect((await at(10 * minute + settleMs)).completed).toEqual(["ses_1"])
    expect(memory.entries.size).toBe(0)
    expect(remote.traces.ses_2).toEqual(["t3"])
  })

  test("after a long outage the first empty listing starts the quiet period rather than ending it", async () => {
    const memory = memoryStore()
    const remote = langfuse({})
    await Effect.runPromise(requestErasure(memory.store, "ses_1", 0))
    const report = await Effect.runPromise(processErasures(memory.store, remote.api, 6 * 60 * minute))
    expect(report.completed).toEqual([])
    expect(memory.entries.get("erasure/ses_1")).toEqual({ requested: 0, clearSince: 6 * 60 * minute })
  })

  test("an unreachable Langfuse leaves the erasure for later, and a month later it is given up", async () => {
    const memory = memoryStore()
    const remote = langfuse({ ses_1: ["t1"] })
    remote.state.down = true
    await Effect.runPromise(requestErasure(memory.store, "ses_1", 0))
    const failing = await Effect.runPromise(processErasures(memory.store, remote.api, minute))
    expect(failing.failed).toEqual([{ sessionID: "ses_1", reason: "Cannot reach http://lf" }])
    expect(memory.entries.size).toBe(1)

    const abandoned = await Effect.runPromise(processErasures(memory.store, remote.api, giveUpMs))
    expect(abandoned.abandoned).toEqual(["ses_1"])
    expect(memory.entries.size).toBe(0)
  })

  test("deletes in batches of at most a hundred traces", async () => {
    const memory = memoryStore()
    const many = Array.from({ length: 250 }, (_, index) => `t${index}`)
    const remote = langfuse({ ses_1: many })
    await Effect.runPromise(requestErasure(memory.store, "ses_1", 0))
    await Effect.runPromise(processErasures(memory.store, remote.api, minute))
    expect(remote.state.deleted.map((batch) => batch.length)).toEqual([100, 100, 50])
  })
})
