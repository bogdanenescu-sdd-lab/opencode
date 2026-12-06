import { describe, expect, test } from "bun:test"
import type { Status } from "../../rpc.js"
import {
  moveSelection,
  clock,
  coverage,
  compact,
  connectionLine,
  deliveryLine,
  deliveryProblem,
  duration,
  fit,
  money,
  outcomeMark,
  plural,
  tokensLine,
  totalTokens,
  windowRows,
} from "./format.js"

const status = (overrides: Partial<Status> = {}): Status => ({
  state: "connected",
  version: "4.88.0",
  host: "http://localhost:3000",
  environment: "opencode",
  captureContent: false,
  delivery: { queuedSpans: 0, sentSpans: 0, droppedSpans: 0, failedSpans: 0, retries: 0 },
  ...overrides,
})

describe("compact", () => {
  test("keeps small numbers and shortens large ones", () => {
    expect([0, 7, 999].map(compact)).toEqual(["0", "7", "999"])
    expect([1_000, 1_500, 2_040, 9_950, 12_400, 999_400].map(compact)).toEqual([
      "1k",
      "1.5k",
      "2k",
      "10k",
      "12k",
      "999k",
    ])
    expect([999_500, 1_000_000, 1_250_000, 15_000_000].map(compact)).toEqual(["1M", "1M", "1.3M", "15M"])
    expect(compact(2_500_000_000)).toBe("2.5B")
  })
})

describe("money", () => {
  test("is nothing for a free model and exact for small costs", () => {
    expect(money(0)).toBeUndefined()
    expect(money(0.0042)).toBe("$0.0042")
    expect(money(0.5)).toBe("$0.50")
    expect(money(12.345)).toBe("$12.35")
    expect(money(250.4)).toBe("$250")
  })
})

describe("duration", () => {
  test("reads naturally from milliseconds to hours", () => {
    expect([480, 999].map(duration)).toEqual(["480 ms", "999 ms"])
    expect([1_000, 4_240, 9_990].map(duration)).toEqual(["1.0s", "4.2s", "10.0s"])
    expect([12_000, 38_400, 59_000].map(duration)).toEqual(["12s", "38s", "59s"])
    expect([60_000, 65_000, 3_599_000].map(duration)).toEqual(["1m", "1m 5s", "59m 59s"])
    expect([3_600_000, 7_380_000].map(duration)).toEqual(["1h", "2h 3m"])
  })
})

describe("clock", () => {
  test("is the 24 hour time of day in the given zone", () => {
    expect(clock(Date.UTC(2026, 10, 30, 7, 5, 9), "UTC")).toBe("07:05:09")
    // A fixed offset of two hours (POSIX writes it with the opposite sign).
    expect(clock(Date.UTC(2026, 10, 30, 23, 59, 59), "Etc/GMT-2")).toBe("01:59:59")
  })
})

describe("fit and plural", () => {
  test("cuts to the width with an ellipsis", () => {
    expect(fit("example-model", 20)).toBe("example-model")
    expect(fit("example-model", 6)).toBe("examp…")
    expect(fit("example-model", 1)).toBe("…")
    expect(fit("example-model", 0)).toBe("")
  })
  test("counts", () => {
    expect([plural(1, "turn"), plural(3, "turn"), plural(2, "match", "matches")]).toEqual([
      "1 turn",
      "3 turns",
      "2 matches",
    ])
  })
})

describe("connectionLine", () => {
  test("says each state in a few words, with the tone of what it means", () => {
    expect(connectionLine(status())).toEqual({ text: "connected, Langfuse 4.88.0", tone: "ok" })
    expect(connectionLine(status({ state: "connecting" }))).toEqual({ text: "connecting…", tone: "muted" })
    expect(connectionLine(status({ state: "unreachable" }))).toEqual({ text: "can't reach Langfuse", tone: "warning" })
    expect(connectionLine(status({ state: "unauthorized" }))).toEqual({ text: "API keys refused", tone: "error" })
    expect(connectionLine(status({ state: "unexpected" }))).toEqual({
      text: "unexpected answer from Langfuse",
      tone: "error",
    })
    expect(connectionLine(status({ state: "disabled" }))).toEqual({ text: "off", tone: "muted" })
  })
})

describe("delivery", () => {
  test("a healthy queue says nothing; trouble says what", () => {
    expect(deliveryProblem(status())).toBeUndefined()
    expect(
      deliveryProblem(
        status({ delivery: { queuedSpans: 5, sentSpans: 0, droppedSpans: 0, failedSpans: 0, retries: 0 } }),
      ),
    ).toBeUndefined()
    expect(
      deliveryProblem(
        status({
          state: "unreachable",
          delivery: { queuedSpans: 5, sentSpans: 0, droppedSpans: 0, failedSpans: 0, retries: 2 },
        }),
      ),
    ).toEqual({
      text: "5 spans waiting",
      tone: "warning",
    })
    expect(
      deliveryProblem(
        status({ delivery: { queuedSpans: 0, sentSpans: 9, droppedSpans: 1_200, failedSpans: 0, retries: 0 } }),
      ),
    ).toEqual({
      text: "1.2k spans dropped",
      tone: "warning",
    })
    expect(
      deliveryProblem(
        status({ delivery: { queuedSpans: 0, sentSpans: 9, droppedSpans: 3, failedSpans: 2, retries: 0 } }),
      ),
    ).toEqual({
      text: "2 spans refused by Langfuse",
      tone: "error",
    })
  })

  test("the full line lists the figures and mentions retries only when there were some", () => {
    expect(
      deliveryLine(
        status({ delivery: { queuedSpans: 2, sentSpans: 1_500, droppedSpans: 0, failedSpans: 0, retries: 0 } }),
      ),
    ).toBe("sent 1.5k · queued 2 · dropped 0 · refused 0")
    expect(
      deliveryLine(status({ delivery: { queuedSpans: 0, sentSpans: 3, droppedSpans: 0, failedSpans: 0, retries: 4 } })),
    ).toContain("retries 4")
  })
})

describe("outcomeMark, tokens and windows", () => {
  test("each outcome has its own mark and tone", () => {
    expect(
      ["running", "succeeded", "failed", "interrupted"].map((outcome) => outcomeMark(outcome as "running").tone),
    ).toEqual(["muted", "ok", "error", "warning"])
    expect(
      new Set(
        ["running", "succeeded", "failed", "interrupted"].map((outcome) => outcomeMark(outcome as "running").mark),
      ).size,
    ).toBe(4)
  })

  test("tokens read as a line, adding what only some models report", () => {
    const tokens = { input: 12_400, output: 1_100, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
    expect(tokensLine(tokens)).toBe("12k in · 1.1k out")
    expect(tokensLine({ ...tokens, reasoning: 300, cacheRead: 8_000, cacheWrite: 500 })).toBe(
      "12k in · 1.1k out · 300 reasoning · 8.5k cached",
    )
    expect(totalTokens({ input: 1, output: 2, reasoning: 3, cacheRead: 4, cacheWrite: 5 })).toBe(15)
  })

  test("a window keeps the selected row in view and stays inside the list", () => {
    expect(windowRows(0, 3, 5)).toEqual({ start: 0, end: 3 })
    expect(windowRows(0, 20, 5)).toEqual({ start: 0, end: 5 })
    expect(windowRows(10, 20, 5)).toEqual({ start: 8, end: 13 })
    expect(windowRows(19, 20, 5)).toEqual({ start: 15, end: 20 })
    expect(windowRows(4, 20, 0)).toEqual({ start: 0, end: 0 })
    expect(windowRows(0, 0, 5)).toEqual({ start: 0, end: 0 })
    for (let selected = 0; selected < 20; selected++) {
      const { start, end } = windowRows(selected, 20, 7)
      expect(selected >= start && selected < end && end - start === 7).toBe(true)
    }
  })
})

describe("moveSelection", () => {
  test("moves by the given rows and stays inside the list", () => {
    expect(moveSelection(2, 1, 5)).toBe(3)
    expect(moveSelection(2, -1, 5)).toBe(1)
    expect(moveSelection(0, -1, 5)).toBe(0)
    expect(moveSelection(4, 1, 5)).toBe(4)
    expect(moveSelection(3, 1, 0)).toBe(0)
    expect(moveSelection(0, 1, 1)).toBe(0)
  })
})

describe("coverage", () => {
  const since = Date.UTC(2026, 10, 30, 7, 0, 9)
  test("says live figures start when the plugin started", () => {
    expect(coverage({ since }, "UTC")).toBe("Counting started 07:00:09; earlier turns are not included.")
    expect(coverage({ since, source: "live" }, "UTC")).toBe(
      "Counting started 07:00:09; earlier turns are not included.",
    )
  })

  test("says history is read back and not live, from the day of its first turn", () => {
    expect(coverage({ since, source: "history" }, "UTC")).toBe(
      "Read back from Langfuse, not live: turns since 30 Nov 2026, 07:00:09.",
    )
  })
})
