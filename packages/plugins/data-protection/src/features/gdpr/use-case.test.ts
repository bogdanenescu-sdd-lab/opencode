import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { exportFileName, mentions, outermost, withDescendants, type SessionEntry } from "./domain.js"
import { eraseSessions, exportSessions, selectSessions, type SessionArchive } from "./use-case.js"

// root ─┬─ child ── grandchild
//       └─ sibling
// other
const sessions: SessionEntry[] = [
  { id: "root", title: "Invoice import" },
  { id: "child", parentID: "root", title: "Explore" },
  { id: "grandchild", parentID: "child", title: "Read files" },
  { id: "sibling", parentID: "root", title: "Review" },
  { id: "other", title: "Release notes" },
]

const said: Record<string, string> = {
  root: "Fix the import for the customer",
  child: "Found a row for Jane.Doe@example.com",
  grandchild: "nothing personal",
  sibling: "ok",
  other: "Mail jane.doe@example.com the notes",
}

/** Sessions in memory, with reads and removals recorded and some refused. */
function memory(refuse: readonly string[] = []) {
  const reads: string[] = []
  const removed: string[] = []
  const archive: SessionArchive<string> = {
    all: () => Effect.succeed(sessions),
    transcript: (id) =>
      Effect.sync(() => {
        reads.push(id)
        return {
          info: { id, title: sessions.find((session) => session.id === id)?.title },
          messages: [{ type: "user", text: said[id] }],
        }
      }),
    remove: (id) =>
      refuse.includes(id)
        ? Effect.fail(new Error("not found"))
        : Effect.sync(() => {
            removed.push(id)
          }),
  }
  return { archive, reads, removed }
}

describe("domain", () => {
  test("a session's subagent sessions are found at every depth", () => {
    expect(withDescendants(sessions, "root")).toEqual(["root", "child", "sibling", "grandchild"])
    expect(withDescendants(sessions, "other")).toEqual(["other"])
  })

  test("a session whose ancestor is also selected is left to go with it", () => {
    expect(outermost(sessions, ["grandchild", "root", "other"])).toEqual(["root", "other"])
    expect(outermost(sessions, ["grandchild", "sibling"])).toEqual(["grandchild", "sibling"])
  })

  test("a mention is found in any text, ignoring case, but not in field names", () => {
    const transcript = { info: { title: "Plan" }, messages: [{ parts: [{ text: "Call JANE today" }] }] }
    expect(mentions(transcript, "jane")).toBe(true)
    expect(mentions(transcript, "parts")).toBe(false)
    expect(mentions(transcript, "  ")).toBe(false)
  })

  test("the export file name sorts by time and has no colons", () => {
    expect(exportFileName(new Date("2026-12-02T12:30:05.123Z"))).toBe(
      "opencode-personal-data-2026-12-02T12-30-05Z.json",
    )
  })
})

describe("selectSessions", () => {
  test("the open session comes with its subagent sessions", async () => {
    const found = await Effect.runPromise(selectSessions(memory().archive, { kind: "session", id: "root" }))
    expect(found.selected).toEqual(["root", "child", "sibling", "grandchild"])
  })

  test("a session no longer stored selects nothing", async () => {
    const found = await Effect.runPromise(selectSessions(memory().archive, { kind: "session", id: "gone" }))
    expect(found.selected).toEqual([])
  })

  test("a search reads every session and selects those that mention the term", async () => {
    const store = memory()
    const found = await Effect.runPromise(selectSessions(store.archive, { kind: "mentioning", term: "jane.doe@" }))
    expect(found.selected).toEqual(["child", "other"])
    expect(store.reads).toEqual(sessions.map((session) => session.id))
  })
})

describe("exportSessions", () => {
  const now = new Date("2026-12-02T12:00:00Z")

  test("exports every session with its messages, reading each once", async () => {
    const store = memory()
    const bundle = await Effect.runPromise(
      exportSessions(store.archive, { kind: "mentioning", term: "Jane.Doe@example.com" }, now),
    )
    expect(bundle).toMatchObject({
      format: "opencode-personal-data-export",
      version: 1,
      exported: "2026-12-02T12:00:00.000Z",
      scope: "mentioning",
      matching: "Jane.Doe@example.com",
    })
    expect(bundle.sessions.map((session) => session.messages)).toEqual([
      [{ type: "user", text: said.child }],
      [{ type: "user", text: said.other }],
    ])
    expect(store.reads).toHaveLength(sessions.length)
  })

  test("every session, when asked for all", async () => {
    const bundle = await Effect.runPromise(exportSessions(memory().archive, { kind: "all" }, now))
    expect(bundle.sessions).toHaveLength(sessions.length)
    expect(bundle).not.toHaveProperty("matching")
  })
})

describe("eraseSessions", () => {
  test("removes each outermost session once, leaving subagent sessions to go with it", async () => {
    const store = memory()
    const result = await Effect.runPromise(
      eraseSessions(
        store.archive,
        sessions,
        sessions.map((session) => session.id),
      ),
    )
    expect(result).toEqual({ removed: 2, failed: [] })
    expect(store.removed).toEqual(["root", "other"])
  })

  test("reports a session it could not remove and removes the rest", async () => {
    const store = memory(["root"])
    const result = await Effect.runPromise(eraseSessions(store.archive, sessions, ["root", "other"]))
    expect(result).toEqual({ removed: 1, failed: ["root"] })
    expect(store.removed).toEqual(["other"])
  })
})
