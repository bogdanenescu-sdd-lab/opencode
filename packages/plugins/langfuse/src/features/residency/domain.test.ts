import { describe, expect, test } from "bun:test"
import { residencyWarning } from "./domain.js"

describe("residencyWarning", () => {
  test("warns for Langfuse Cloud regions outside the EU, naming what is stored", () => {
    expect(residencyWarning("https://us.cloud.langfuse.com", false)).toStartWith(
      "Traces (models, tokens, costs and timings, without content) are stored in the Langfuse Cloud US data region",
    )
    expect(residencyWarning("https://JP.cloud.langfuse.com", true)).toStartWith(
      "Traces, including prompts, answers and tool output, are stored in the Langfuse Cloud Japan data region",
    )
    expect(residencyWarning("https://hipaa.cloud.langfuse.com/", false)).toContain("outside the EU")
  })

  test("is quiet for the EU region and for a self-hosted Langfuse", () => {
    expect(residencyWarning("https://cloud.langfuse.com", true)).toBeUndefined()
    expect(residencyWarning("http://localhost:3000", true)).toBeUndefined()
    expect(residencyWarning("https://langfuse.example.eu/sub", true)).toBeUndefined()
  })
})
