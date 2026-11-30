import { Effect } from "effect"
import type { LangfuseApi, Rating } from "../../shared/langfuse-api.js"

export interface FeedbackPorts {
  readonly api: Pick<LangfuseApi, "score">
  /** Ratings kept to show on the turn, the longest unused forgotten past this. */
  readonly maxRatings: number
}

/** Sends a rating to Langfuse and remembers it, so the screens can show which turns were rated and how. */
export function createFeedback(ports: FeedbackPorts) {
  const ratings = new Map<string, Rating>()

  /** Nothing when the rating was stored, otherwise what went wrong. */
  const rate = (traceId: string, rating: Rating): Effect.Effect<string | undefined> =>
    ports.api.score({ traceId, rating }).pipe(
      Effect.as(undefined),
      Effect.tap(() =>
        Effect.sync(() => {
          ratings.delete(traceId)
          ratings.set(traceId, rating)
          while (ratings.size > ports.maxRatings) {
            const oldest = ratings.keys().next()
            if (!oldest.done) ratings.delete(oldest.value)
          }
        }),
      ),
      Effect.catch((error) => Effect.succeed(`Langfuse did not take the rating: ${error.message}`)),
    )

  return { rate, ratingOf: (traceId: string) => ratings.get(traceId) }
}

export type Feedback = ReturnType<typeof createFeedback>
