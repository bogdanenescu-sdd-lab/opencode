import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { LangfuseError, type Rating } from "../../shared/langfuse-api.js"
import { createFeedback } from "./use-case.js"

const fixture = (fail = false, maxRatings = 2) => {
  const sent: Array<[string, Rating]> = []
  const feedback = createFeedback({
    api: {
      score: ({ traceId, rating }) => {
        sent.push([traceId, rating])
        return fail
          ? Effect.fail(new LangfuseError({ kind: "unreachable", message: "Cannot reach http://lf" }))
          : Effect.void
      },
    },
    maxRatings,
  })
  return { feedback, sent }
}

describe("createFeedback", () => {
  test("sends the rating and remembers it, a later rating replacing it", async () => {
    const { feedback, sent } = fixture()
    expect(await Effect.runPromise(feedback.rate("t1", "good"))).toBeUndefined()
    expect(feedback.ratingOf("t1")).toBe("good")
    await Effect.runPromise(feedback.rate("t1", "bad"))
    expect(feedback.ratingOf("t1")).toBe("bad")
    expect(sent).toEqual([
      ["t1", "good"],
      ["t1", "bad"],
    ])
  })

  test("a rating Langfuse did not take says why and is not remembered", async () => {
    const { feedback } = fixture(true)
    expect(await Effect.runPromise(feedback.rate("t1", "good"))).toBe(
      "Langfuse did not take the rating: Cannot reach http://lf",
    )
    expect(feedback.ratingOf("t1")).toBeUndefined()
  })

  test("forgets the longest unused rating past its limit", async () => {
    const { feedback } = fixture()
    for (const id of ["a", "b", "c"]) await Effect.runPromise(feedback.rate(id, "good"))
    expect([feedback.ratingOf("a"), feedback.ratingOf("b"), feedback.ratingOf("c")]).toEqual([
      undefined,
      "good",
      "good",
    ])
  })
})
