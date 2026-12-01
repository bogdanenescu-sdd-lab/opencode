import { describe, expect, test } from "bun:test"
import { duration, money, percent, tokenCount } from "./format.js"

describe("format", () => {
  test("token counts", () => {
    expect([0, 842, 1_000, 48_200, 216_832, 999_499, 999_600, 1_234_567].map(tokenCount)).toEqual([
      "0",
      "842",
      "1k",
      "48.2k",
      "217k",
      "999k",
      "1m",
      "1.2m",
    ])
  })

  test("money", () => {
    expect([0, 0.0042, 0.02, 1.5].map(money)).toEqual(["$0.00", "$0.0042", "$0.02", "$1.50"])
  })

  test("durations", () => {
    expect([4_200, 1_182_000, 4_032_000].map(duration)).toEqual(["4.2s", "19m 42s", "1h 07m 12s"])
  })

  test("percent", () => {
    expect(percent(0.874)).toBe("87%")
  })
})
