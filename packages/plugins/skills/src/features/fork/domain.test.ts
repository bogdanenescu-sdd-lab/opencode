import { describe, expect, test } from "bun:test"
import { agentFor, forkReport, lastAnswer, modelFor } from "./domain.js"

describe("agentFor", () => {
  test("maps Claude Code's agent names and keeps OpenCode's", () => {
    expect([undefined, "general-purpose", "Explore", "plan", "reviewer"].map(agentFor)).toEqual([
      "general",
      "general",
      "explore",
      "plan",
      "reviewer",
    ])
  })
})

describe("modelFor", () => {
  const parse = (text: string) => {
    if (text.endsWith("/")) throw new Error("bad")
    return `ref:${text}`
  }

  test("reads provider/model, and means the session's model for inherit, aliases and bad references", () => {
    expect(modelFor("lmstudio/example#high", parse)).toBe("ref:lmstudio/example#high")
    expect([undefined, "inherit", "sonnet", "broken/"].map((model) => modelFor(model, parse))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })
})

describe("lastAnswer", () => {
  test("is the text of the last answer", () => {
    expect(
      lastAnswer([
        { type: "user", content: "hi" },
        { type: "assistant", content: [{ type: "text", text: "first" }] },
        {
          type: "assistant",
          content: [
            { type: "reasoning", text: "hidden" },
            { type: "text", text: "second" },
          ],
        },
        { type: "idle" },
      ]),
    ).toBe("second")
  })

  test("is undefined without an answer", () => {
    expect(lastAnswer([{ type: "user" }, { type: "idle" }])).toBeUndefined()
    expect(lastAnswer([{ type: "assistant", content: [{ type: "tool-call" }] }])).toBeUndefined()
  })
})

describe("forkReport", () => {
  test("says what came back", () => {
    expect(forkReport({ id: "audit", answer: "All good." })).toBe(
      'Result of the "audit" skill, run as a subagent:\n\nAll good.',
    )
    expect(forkReport({ id: "audit", answer: undefined })).toContain("finished without an answer")
    expect(forkReport({ id: "audit", answer: undefined, failed: "no model" })).toContain("failed: no model")
  })
})
