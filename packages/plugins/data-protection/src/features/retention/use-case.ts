import { Effect } from "effect"
import { expiredSessions, type SessionAge } from "./domain.js"

export interface Page<Id extends string, Cursor> {
  readonly sessions: readonly SessionAge<Id>[]
  readonly next?: Cursor
}

export interface SessionStore<Id extends string, Cursor> {
  /** Top-level sessions, a page at a time; the first page without a cursor. */
  readonly page: (cursor: Cursor | undefined) => Effect.Effect<Page<Id, Cursor>, Error>
  readonly remove: (id: Id) => Effect.Effect<void, Error>
}

/**
 * Removes the sessions inactive for longer than `days`. Every session is listed first, then removed, so removals
 * never shift the pages being read. A session that cannot be removed, such as one another OpenCode process removed a
 * moment before, is reported and the rest still go.
 */
export const removeExpired = Effect.fn("DataProtection.removeExpired")(function* <Id extends string, Cursor>(
  store: SessionStore<Id, Cursor>,
  now: number,
  days: number,
) {
  const sessions: SessionAge<Id>[] = []
  for (let cursor: Cursor | undefined = undefined, first = true; first || cursor !== undefined; first = false) {
    const page: Page<Id, Cursor> = yield* store.page(cursor)
    sessions.push(...page.sessions)
    cursor = page.next
  }
  const expired = expiredSessions(sessions, now, days)
  const failed: string[] = []
  for (const session of expired)
    yield* store.remove(session.id).pipe(Effect.catch(() => Effect.sync(() => void failed.push(session.id))))
  return { removed: expired.length - failed.length, failed }
})
