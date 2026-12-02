import { describe, expect, test } from "bun:test"
import { readSettings } from "../../shared/settings.js"
import { langfuseStatus } from "./status.js"

const settings = (options: Record<string, unknown>) => {
  const result = readSettings(options)
  if (!result.ok) throw new Error(result.errors.join("; "))
  return result.settings
}

describe("langfuseStatus", () => {
  test("names the Langfuse host and its data region, and whether content goes there", () => {
    const status = langfuseStatus(settings({ host: "https://us.cloud.langfuse.com", captureContent: true }), undefined)
    expect(status.state).toBe("on")
    expect(status.recipients).toEqual([
      expect.objectContaining({
        name: "Langfuse at us.cloud.langfuse.com",
        location: "the Langfuse Cloud US data region, outside the EU",
        data: expect.stringContaining("with prompts, answers and tool output"),
      }),
    ])
  })

  test("a self-hosted Langfuse is where the organisation hosts it", () => {
    const status = langfuseStatus(settings({ host: "https://langfuse.example.eu" }), undefined)
    expect(status.recipients[0].location).toBe("where the organisation hosts it")
  })

  test("off says why", () => {
    expect(
      langfuseStatus(settings({}), "Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces."),
    ).toMatchObject({
      state: "off",
      problem: expect.stringContaining("LANGFUSE_PUBLIC_KEY"),
    })
    expect(langfuseStatus(undefined, "Invalid plugin options.").state).toBe("invalid")
  })
})
