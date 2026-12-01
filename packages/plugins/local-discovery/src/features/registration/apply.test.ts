import { describe, expect, test } from "bun:test"
import { inputLimit } from "./apply.js"

describe("inputLimit", () => {
  test("starts compaction with the buffer left free under the default reserve", () => {
    // Compaction starts at input − max(15% of input, 16k): 178,568 − 26,785 = 151,783, 70% of the window.
    expect(inputLimit(216_832, 0.3)).toBe(178_568)
  })

  test("uses the share alone for a window too small for the minimum reserve", () => {
    // Below 32k the reserve is 15% only: 13,492 − 2,023 = 11,469, 70% of the window.
    expect(inputLimit(16_384, 0.3)).toBe(13_492)
  })

  test("leaves the input unset when the default reserve already keeps the buffer free", () => {
    expect([inputLimit(216_832, 0), inputLimit(216_832, 0.15), inputLimit(40_960, 0.3)]).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })
})
