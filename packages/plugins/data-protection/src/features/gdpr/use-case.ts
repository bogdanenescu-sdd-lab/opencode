import { Effect } from "effect"
import {
  exportBundle,
  mentions,
  outermost,
  withDescendants,
  type Scope,
  type SessionEntry,
  type Transcript,
} from "./domain.js"

export interface SessionArchive<Id extends string> {
  /** Every session on this computer, in every project, subagent sessions included. */
  readonly all: () => Effect.Effect<readonly SessionEntry<Id>[], Error>
  readonly transcript: (id: Id) => Effect.Effect<Transcript, Error>
  /** Removes the session with its messages and the subagent sessions below it. */
  readonly remove: (id: Id) => Effect.Effect<void, Error>
}

/** The sessions a request covers, each with its subagent sessions, oldest first as OpenCode lists them. */
export const selectSessions = Effect.fn("DataProtection.selectSessions")(function* <Id extends string>(
  archive: SessionArchive<Id>,
  scope: Scope,
) {
  const sessions = yield* archive.all()
  if (scope.kind === "all") return { sessions, selected: sessions.map((session) => session.id) }
  if (scope.kind === "session") {
    const session = sessions.find((entry) => entry.id === scope.id)
    return { sessions, selected: session ? withDescendants(sessions, session.id) : [] }
  }
  // Only the full text says whether a session mentions someone; OpenCode's own search covers titles.
  const selected: Id[] = []
  for (const session of sessions)
    if (mentions(yield* archive.transcript(session.id), scope.term)) selected.push(session.id)
  return { sessions, selected }
})

/** Everything stored of the sessions a request covers, as one export file's content. */
export const exportSessions = Effect.fn("DataProtection.exportSessions")(function* <Id extends string>(
  archive: SessionArchive<Id>,
  scope: Scope,
  now: Date,
) {
  // A search has read every transcript already; each is read from the server once.
  const read = new Map<Id, Transcript>()
  const remembering: SessionArchive<Id> = {
    ...archive,
    transcript: (id) => {
      const known = read.get(id)
      if (known) return Effect.succeed(known)
      return archive.transcript(id).pipe(Effect.tap((transcript) => Effect.sync(() => void read.set(id, transcript))))
    },
  }
  const found = yield* selectSessions(remembering, scope)
  const transcripts = yield* Effect.forEach(found.selected, (id) => remembering.transcript(id))
  return exportBundle(scope, transcripts, now)
})

/**
 * Removes the given sessions, each with its subagent sessions. A session that cannot be removed, such as one removed a
 * moment before, is reported and the rest still go.
 */
export const eraseSessions = Effect.fn("DataProtection.eraseSessions")(function* <Id extends string>(
  archive: SessionArchive<Id>,
  sessions: readonly SessionEntry<Id>[],
  selected: readonly Id[],
) {
  const targets = outermost(sessions, selected)
  const failed: Id[] = []
  for (const id of targets) yield* archive.remove(id).pipe(Effect.catch(() => Effect.sync(() => void failed.push(id))))
  return { removed: targets.length - failed.length, failed }
})
