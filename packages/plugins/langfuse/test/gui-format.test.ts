import { describe, expect, test } from "bun:test"
import type { Status, TurnRow } from "../src/rpc.js"
import {
  compact,
  connectionLine,
  deliveryLine,
  deliveryProblem,
  duration,
  money,
  outcomeMark,
  plural,
  tokensLine,
  totalTokens,
} from "../src/shared/presentation/format.js"
import gui from "../gui/format.js"

// The desktop panel's formatters are a plain CommonJS copy of the terminal view's (the app loads gui/ as is). The two
// must say the same thing for the same figures.

const numbers = [
  0, 0.4, 7, 999, 999.4, 999.5, 1_000, 1_499, 1_500, 9_949, 9_950, 12_345, 999_499, 999_500, 1_250_000, 7_500_000_000,
  -1_500,
]
const costs = [0, 0.0001, 0.0042, 0.01, 0.5, 12.345, 99.99, 100, 2_500]
const durations = [
  0, 480, 999, 1_000, 4_240, 9_999, 10_000, 38_000, 59_999, 60_000, 65_000, 3_599_000, 3_600_000, 7_380_000,
]
const status = (state: Status["state"], delivery: Partial<Status["delivery"]> = {}, version?: string): Status => ({
  state,
  ...(version === undefined ? {} : { version }),
  host: "http://localhost:3000",
  environment: "opencode",
  captureContent: false,
  delivery: { queuedSpans: 0, sentSpans: 0, droppedSpans: 0, failedSpans: 0, retries: 0, ...delivery },
})
const statuses = [
  status("connected", {}, "4.88.0"),
  status("connected"),
  status("connecting", { queuedSpans: 3 }),
  status("unreachable", { queuedSpans: 1_500, retries: 2 }),
  status("unauthorized", { failedSpans: 12 }),
  status("unexpected", { droppedSpans: 4 }),
  status("disabled"),
]
const tokens = [
  { input: 2_500, output: 52, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  { input: 12_400, output: 1_100, reasoning: 640, cacheRead: 30_000, cacheWrite: 1_200 },
]

describe("desktop panel formatters match the terminal view's", () => {
  test("numbers, money and durations", () => {
    for (const value of numbers) expect(gui.compact(value)).toBe(compact(value))
    for (const value of costs) expect(gui.money(value)).toBe(money(value))
    for (const value of durations) expect(gui.duration(value)).toBe(duration(value))
    for (const count of [0, 1, 2]) {
      expect(gui.plural(count, "turn")).toBe(plural(count, "turn"))
      expect(gui.plural(count, "child", "children")).toBe(plural(count, "child", "children"))
    }
  })

  test("connection and delivery lines", () => {
    for (const value of statuses) {
      expect(gui.connectionLine(value)).toEqual(connectionLine(value))
      expect(gui.deliveryLine(value)).toBe(deliveryLine(value))
      expect(gui.deliveryProblem(value)).toEqual(deliveryProblem(value))
    }
  })

  test("outcome marks and token lines", () => {
    for (const outcome of ["running", "succeeded", "failed", "interrupted"] satisfies TurnRow["outcome"][])
      expect(gui.outcomeMark(outcome)).toEqual(outcomeMark(outcome))
    for (const value of tokens) {
      expect(gui.tokensLine(value)).toBe(tokensLine(value))
      expect(gui.totalTokens(value)).toBe(totalTokens(value))
    }
  })
})
