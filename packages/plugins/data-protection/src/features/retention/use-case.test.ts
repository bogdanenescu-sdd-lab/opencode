import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { expiredSessions } from "./domain.js"
import { removeExpired, type SessionStore } from "./use-case.js"

const day = 86_400_000
const now = Date.parse("2026-12-02T12:00:00Z")

describe("expiredSessions", () => {
  test("is the sessions inactive for longer than the period", () => {
    const sessions = [
      { id: "old", updated: now - 31 * day },
      { id: "edge", updated: now - 30 * day },
      { id: "new", updated: now - day },
    ]
    expect(expiredSessions(sessions, now, 30).map((session) => session.id)).toEqual(["old"])
  })
})

/** Sessions in memory, two to a page, with removals recorded and some refused. */
function memory(ages: Record<string, number>, refuse: readonly string[] = []) {
  const ids = Object.keys(ages)
  const removed: string[] = []
  const store: SessionStore<string, number> = {
    page: (cursor) =>
      Effect.sync(() => {
        const start = cursor ?? 0
        const slice = ids.slice(start, start + 2).map((id) => ({ id, updated: now - (ages[id] ?? 0) * day }))
        return start + 2 < ids.length ? { sessions: slice, next: start + 2 } : { sessions: slice }
      }),
    remove: (id) =>
      refuse.includes(id)
        ? Effect.fail(new Error("not found"))
        : Effect.sync(() => {
            removed.push(id)
          }),
  }
  return { store, removed }
}

describe("removeExpired", () => {
  test("reads every page, then removes the expired sessions", async () => {
    const sessions = memory({ a: 90, b: 2, c: 45, d: 31, e: 1 })
    expect(await Effect.runPromise(removeExpired(sessions.store, now, 30))).toEqual({ removed: 3, failed: [] })
    expect(sessions.removed).toEqual(["a", "c", "d"])
  })

  test("reports a session it could not remove and removes the rest", async () => {
    const sessions = memory({ a: 90, b: 60 }, ["a"])
    expect(await Effect.runPromise(removeExpired(sessions.store, now, 30))).toEqual({ removed: 1, failed: ["a"] })
    expect(sessions.removed).toEqual(["b"])
  })

  test("removes nothing when nothing is old enough", async () => {
    const sessions = memory({ a: 1 })
    expect(await Effect.runPromise(removeExpired(sessions.store, now, 30))).toEqual({ removed: 0, failed: [] })
  })
})
