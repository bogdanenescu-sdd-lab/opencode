import { Clock, Effect, Schema } from "effect"
import { expiresAt, fresh, TokenAnswer, type Source, type Token } from "./domain.js"

export type FetchToken = (source: Source, scope: string) => Effect.Effect<unknown, Error>

/**
 * Entra ID tokens for one source, by scope, kept in memory and reused until five minutes before they expire. Only
 * the process holds them; they are never written anywhere.
 */
export function tokenCache(source: Source, fetchToken: FetchToken) {
  const tokens = new Map<string, Token>()
  return Effect.fn("EuResidency.token")(function* (scope: string) {
    const now = yield* Clock.currentTimeMillis
    const cached = tokens.get(scope)
    if (fresh(cached, now)) return cached.value
    const answer = yield* fetchToken(source, scope).pipe(
      Effect.flatMap((raw) =>
        Schema.decodeUnknownEffect(TokenAnswer)(raw).pipe(
          Effect.mapError((cause) => new Error(`unexpected token answer: ${cause.message}`)),
        ),
      ),
    )
    const token = { value: answer.access_token, expiresAt: expiresAt(answer, now) }
    tokens.set(scope, token)
    return token.value
  })
}
