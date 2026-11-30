import { describe, expect, test } from "bun:test"
import { effortFor } from "./domain.js"

describe("effortFor", () => {
  const variants = [
    { id: "low", settings: { reasoningEffort: "low" } },
    { id: "high", settings: { reasoningEffort: "high", reasoningSummary: "auto", cache: { key: "x" } } },
    { id: "max", body: { chat_template_kwargs: { enable_thinking: true } } },
    { id: "default" },
  ]

  test("applies the settings of the variant named after the effort, without model-wide ones", () => {
    expect(effortFor("high", variants)).toEqual({
      kind: "apply",
      settings: { reasoningEffort: "high", reasoningSummary: "auto" },
    })
  })

  test("says why when the model has no such variant, or one that a plugin can't apply", () => {
    expect(effortFor("xhigh", variants)).toEqual({
      kind: "none",
      reason: 'the model has no "xhigh" variant, so its effort isn\'t changed',
    })
    expect(effortFor("max", variants).kind).toBe("none")
    expect(effortFor("default", variants)).toEqual({
      kind: "none",
      reason: 'the model\'s "default" variant has no settings to apply',
    })
  })
})
