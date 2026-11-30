import { Effect } from "effect"

/**
 * Applies `expand` to the text of a tool result, which is either one string or a list of parts. Only text parts
 * change. When `expand` fails, the whole result becomes `failed(error)`, so the model gets the reason instead of a
 * skill with commands that never ran.
 */
export function expandToolContent<Part extends { readonly type: string }, E>(
  content: string | ReadonlyArray<Part> | undefined,
  expand: (text: string) => Effect.Effect<string, E>,
  failed: (error: E) => string,
): Effect.Effect<string | ReadonlyArray<Part> | undefined> {
  if (content === undefined) return Effect.succeed(undefined)
  const expanded: Effect.Effect<string | ReadonlyArray<Part>, E> =
    typeof content === "string"
      ? expand(content)
      : Effect.forEach(content, (part) =>
          "text" in part && typeof part.text === "string"
            ? expand(part.text).pipe(Effect.map((text): Part => ({ ...part, text })))
            : Effect.succeed(part),
        )
  return expanded.pipe(Effect.catch((error) => Effect.succeed(failed(error))))
}
