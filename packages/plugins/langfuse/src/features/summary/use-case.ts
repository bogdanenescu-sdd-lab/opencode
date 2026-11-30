import type { FinishedTurn, TraceEvent, Tracker } from "../../shared/turns.js"
import type { Summaries } from "./domain.js"
import type { Publisher } from "./publisher.js"

/**
 * Called after the tracker has applied an event. A finished turn is added to its session's totals, and the session is
 * marked as changed whenever it has a turn running or one just ended, which is when its figures can have moved.
 */
export function observe(
  ports: {
    readonly summaries: Summaries
    readonly tracker: Pick<Tracker, "current">
    readonly publisher: Pick<Publisher, "mark">
  },
  event: TraceEvent,
  finished: FinishedTurn | undefined,
) {
  if (finished !== undefined) ports.summaries.record(finished)
  const sessions = new Set([event.sessionID, ...(finished === undefined ? [] : [finished.sessionID])])
  for (const sessionID of sessions)
    if (finished?.sessionID === sessionID || ports.tracker.current(sessionID) !== undefined)
      ports.publisher.mark(sessionID)
}
