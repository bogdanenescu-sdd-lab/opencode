import { describe, expect, test } from "bun:test"
import { detectorNames } from "./detectors.js"
import { describeCounts, maskDeep, maskText, Placeholders } from "./mask.js"

describe("maskText", () => {
  test("replaces each value with a numbered placeholder, the same value with the same one", () => {
    const placeholders = new Placeholders()
    expect(maskText("ian@example.com wrote to ana@example.com, cc ian@example.com", detectorNames, placeholders)).toBe(
      "[EMAIL_1] wrote to [EMAIL_2], cc [EMAIL_1]",
    )
    expect(describeCounts(placeholders.counts)).toBe("3 email")
  })

  test("numbers placeholders in reading order", () => {
    expect(maskText("first a@example.com, then b@example.com", detectorNames, new Placeholders())).toBe(
      "first [EMAIL_1], then [EMAIL_2]",
    )
  })

  test("leaves text without personal data as it is", () => {
    expect(maskText("const port = 51998", detectorNames, new Placeholders())).toBe("const port = 51998")
  })
})

describe("maskDeep", () => {
  const request = {
    system: [{ type: "text", text: "Support line +49 30 1234 5678" }],
    messages: [
      { role: "user", content: [{ type: "text", text: "Refund card 4111 1111 1111 1111 for ana@example.com" }] },
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            id: "call_ana@example.com",
            name: "shell",
            input: { command: "grep ana@example.com crm.csv" },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "call_ana@example.com",
            name: "shell",
            result: { type: "text", value: "ana@example.com,FR14 2004 1010 0505 0001 3M02 606" },
          },
        ],
      },
      { role: "user", content: [{ type: "media", mediaType: "image/png", data: "ana@example.com" }] },
    ],
  }

  test("masks every string a request carries, across messages, with shared numbering", () => {
    const placeholders = new Placeholders()
    const masked = maskDeep(request, detectorNames, placeholders)
    expect(masked.system[0]?.text).toBe("Support line [PHONE_1]")
    expect(JSON.stringify(masked.messages[0])).toContain("Refund card [CARD_1] for [EMAIL_1]")
    expect(JSON.stringify(masked.messages[1])).toContain('"command":"grep [EMAIL_1] crm.csv"')
    expect(JSON.stringify(masked.messages[2])).toContain('"value":"[EMAIL_1],[IBAN_1]"')
    expect(describeCounts(placeholders.counts)).toBe("1 phone, 1 card, 3 email, 1 iban")
  })

  test("leaves IDs, names, types and media data as they are, so calls still match their results", () => {
    const masked = maskDeep(request, detectorNames, new Placeholders())
    expect(masked.messages[1]?.content[0]).toMatchObject({
      type: "tool-call",
      id: "call_ana@example.com",
      name: "shell",
    })
    expect(masked.messages[2]?.content[0]).toMatchObject({ id: "call_ana@example.com" })
    expect(masked.messages[3]?.content[0]).toEqual({ type: "media", mediaType: "image/png", data: "ana@example.com" })
  })

  test("returns a copy and leaves the request it was given untouched", () => {
    const copy = structuredClone(request)
    maskDeep(request, detectorNames, new Placeholders())
    expect(request).toEqual(copy)
  })

  test("keeps numbers, booleans and nulls", () => {
    expect(maskDeep({ count: 3, ok: true, none: null }, detectorNames, new Placeholders())).toEqual({
      count: 3,
      ok: true,
      none: null,
    })
  })
})
