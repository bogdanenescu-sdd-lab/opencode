import { describe, expect, test } from "bun:test"
import type { TurnRow } from "../../rpc.js"
import { headerLine, layoutFor, turnLine } from "./rows.js"

const start = Date.UTC(2026, 10, 30, 7, 5, 9)
const row = (overrides: Partial<TurnRow> = {}): TurnRow => ({
  traceId: "t",
  startedAt: start,
  endedAt: start + 4_240,
  outcome: "succeeded",
  durationMs: 4_240,
  agent: "build",
  models: ["example-model"],
  steps: 2,
  toolCalls: 1,
  errors: 0,
  cost: 0,
  tokens: { input: 2_500, output: 52, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  subagent: false,
  ...overrides,
})
const line = (overrides: Partial<TurnRow>, width: number, now = start + 99_000) =>
  turnLine(row(overrides), { now, width, timeZone: "UTC" })

describe("layoutFor", () => {
  test("drops the models, then the cost, then the counts as the room shrinks", () => {
    expect(layoutFor(100)).toEqual({ counts: true, cost: true, models: true })
    expect(layoutFor(79)).toEqual({ counts: true, cost: true, models: false })
    expect(layoutFor(61)).toEqual({ counts: true, cost: false, models: false })
    expect(layoutFor(51)).toEqual({ counts: false, cost: false, models: false })
  })
})

describe("turnLine", () => {
  test("a finished turn: time, how long it took, calls, tools, tokens, cost and model", () => {
    const result = line({ cost: 0.0042 }, 100)
    expect(result).toMatchObject({ mark: "✓", tone: "ok" })
    expect(result.text).toBe("07:05:09    4.2s     2     1    2.6k  $0.0042 example-model")
  })

  test("a free model has a dash for its cost", () => {
    expect(line({}, 100).text).toContain("       - example-model")
  })

  test("a running turn counts up from its start instead of showing a duration", () => {
    const result = line({ outcome: "running", endedAt: undefined, durationMs: 0 }, 100, start + 65_000)
    expect(result).toMatchObject({ mark: "▶", tone: "muted" })
    expect(result.text).toContain("1m 5s")
  })

  test("failed and interrupted turns carry their own tone", () => {
    expect(line({ outcome: "failed" }, 100)).toMatchObject({ mark: "✗", tone: "error" })
    expect(line({ outcome: "interrupted" }, 100)).toMatchObject({ mark: "⚠", tone: "warning" })
  })

  test("a subagent's turn says so, and several models are listed", () => {
    expect(line({ subagent: true, models: ["a", "b"] }, 100).text).toContain("subagent a, b")
  })

  test("a long model list is cut so the line never runs past its room", () => {
    const models = ["a-very-long-model-name-from-some-provider", "another-very-long-model-name", "third"]
    for (const width of [80, 90, 100, 140]) {
      const result = line({ models }, width)
      // The mark and its selector take two columns and the space after them one.
      expect(2 + 1 + result.text.length).toBeLessThanOrEqual(width)
    }
    // A cut line uses exactly the room it has.
    for (const width of [80, 90, 100]) expect(2 + 1 + line({ models }, width).text.length).toBe(width)
    expect(line({ models }, 90).text).toContain("…")
    expect(line({ models }, 140).text).not.toContain("…")
  })

  test("narrow lines keep the time, the duration and the tokens", () => {
    const result = line({}, 40)
    expect(result.text).toBe("07:05:09    4.2s    2.6k")
    expect(2 + 1 + result.text.length).toBeLessThanOrEqual(40)
  })
})

describe("headerLine", () => {
  test("has the labels of the columns the lines have", () => {
    const wide = headerLine(100)
    expect(wide).toContain("calls")
    expect(wide).toContain("tools")
    expect(wide).toContain("cost")
    expect(wide).toContain("models")
    const narrow = headerLine(40)
    expect(narrow).not.toContain("calls")
    expect(narrow).toContain("tokens")
    // Each label ends in the same column as its values. Rows start three columns in, after the selector, mark and space.
    const result = line({}, 100).text
    const end = (text: string, word: string) => text.indexOf(word) + word.length
    expect(end(wide, "took")).toBe(3 + end(result, "4.2s"))
    expect(end(wide, "tokens")).toBe(3 + end(result, "2.6k"))
    expect(end(wide, "cost")).toBe(3 + end(result, "-"))
  })
})
