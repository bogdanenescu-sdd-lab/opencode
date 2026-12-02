/** A session as retention sees it: when it was last active. */
export interface SessionAge<Id extends string = string> {
  readonly id: Id
  /** Milliseconds since the epoch of the latest activity. */
  readonly updated: number
}

/**
 * The sessions not active for longer than `days`. Only top-level sessions are listed: removing one removes the
 * subagent sessions it started.
 */
export function expiredSessions<Id extends string>(sessions: readonly SessionAge<Id>[], now: number, days: number) {
  const cutoff = now - days * 86_400_000
  return sessions.filter((session) => session.updated < cutoff)
}
