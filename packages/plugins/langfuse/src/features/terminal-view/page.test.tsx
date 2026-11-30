import { describe, expect, test } from "bun:test"
import { colorOf, draw, palette, rgb, statusOf, summaryOf, turnRow, viewOf } from "../../../test/terminal-view.js"
import { pageHelp, TracePage } from "./page.js"

const page =
  (input: Parameters<typeof viewOf>[0], size: { width: number; height: number }, selected = 0) =>
  () => <TracePage palette={palette} view={viewOf(input)} size={size} selected={selected} timeZone="UTC" />
const WIDE = { width: 100, height: 32 }
const NARROW = { width: 44, height: 26 }
const nonEmpty = (lines: string[]) => lines.filter((line) => line !== "")
const turnsAt = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    turnRow({
      traceId: `trace-${index}`,
      startedAt: Date.UTC(2026, 10, 30, 7, 5, index),
      url: `http://lf/traces/trace-${index}`,
    }),
  )

describe("TracePage", () => {
  test("shows the connection, the session's totals and its turns", async () => {
    const { lines } = await draw(page({ summary: summaryOf({ turns: turnsAt(3) }), status: statusOf() }, WIDE), WIDE)
    const text = nonEmpty(lines).map((line) => line.trim())
    expect(text.slice(0, 3)).toEqual([
      "Langfuse  connected, Langfuse 4.88.0",
      "http://localhost:3000 · project OpenCode · environment opencode",
      "sent 40 · queued 0 · dropped 0 · refused 0",
    ])
    expect(text).toContain("5 turns · 12 model calls · 9 tool calls")
    expect(text).toContain("12k in · 1.1k out")
    expect(text).toContain("1m 20s in turns · 120 ms to first token · 850 ms per model call")
    expect(text).toContain("Counting started 07:00:00; earlier turns are not included.")
    expect(text.some((line) => line.startsWith("time") && line.includes("models"))).toBe(true)
    expect(text.filter((line) => /^[›✓]?\s?✓?\s*07:05:0\d/.test(line.replace("›", "")))).toHaveLength(3)
    expect(text.at(-1)).toBe(pageHelp)
  })

  test("says when the figures are read back from Langfuse and not live", async () => {
    const { lines } = await draw(page({ summary: summaryOf({ source: "history" }), status: statusOf() }, WIDE), WIDE)
    const text = nonEmpty(lines).map((line) => line.trim())
    expect(text).toContain("Read back from Langfuse, not live: turns since 30 Nov 2026, 07:00:00.")
    expect(text.some((line) => line.startsWith("Counting started"))).toBe(false)
  })

  test("shows how the selected turn was rated, with its link, and tells how to rate", async () => {
    const turns = turnsAt(2).map((turn, index) => (index === 1 ? { ...turn, rating: "bad" as const } : turn))
    const { lines } = await draw(page({ summary: summaryOf({ turns }), status: statusOf() }, WIDE, 1), WIDE)
    const text = nonEmpty(lines).map((line) => line.trim())
    expect(text).toContain("rated bad · http://lf/traces/trace-1")
    expect(text.at(-1)).toContain("g good · b bad")
    const unrated = await draw(page({ summary: summaryOf({ turns: turnsAt(2) }), status: statusOf() }, WIDE, 1), WIDE)
    expect(nonEmpty(unrated.lines).map((line) => line.trim())).toContain("http://lf/traces/trace-1")
  })

  test("the selected turn is marked and its link is shown", async () => {
    const { lines } = await draw(page({ summary: summaryOf({ turns: turnsAt(3) }), status: statusOf() }, WIDE, 1), WIDE)
    const rows = lines.filter((line) => line.includes("07:05:0"))
    expect(rows.map((line) => line.includes("›"))).toEqual([false, true, false])
    expect(lines.some((line) => line.trim() === "http://lf/traces/trace-1")).toBe(true)
  })

  test("each outcome has its mark and colour", async () => {
    const turns = [
      turnRow({ outcome: "succeeded", startedAt: Date.UTC(2026, 10, 30, 7, 5, 1) }),
      turnRow({ outcome: "failed", startedAt: Date.UTC(2026, 10, 30, 7, 5, 2) }),
      turnRow({ outcome: "interrupted", startedAt: Date.UTC(2026, 10, 30, 7, 5, 3) }),
      turnRow({ outcome: "running", startedAt: Date.UTC(2026, 10, 30, 7, 5, 4), endedAt: undefined }),
    ]
    const { lines, spans } = await draw(page({ summary: summaryOf({ turns }), status: statusOf() }, WIDE), WIDE)
    const marks = lines.filter((line) => line.includes("07:05:0")).map((line) => /[✓✗⚠▶]/.exec(line)?.[0])
    expect(marks).toEqual(["✓", "✗", "⚠", "▶"])
    expect(colorOf(spans, "✗")).toEqual(rgb(palette.error))
    expect(colorOf(spans, "⚠")).toEqual(rgb(palette.warning))
  })

  test("a running turn's time counts up from its start", async () => {
    const start = Date.UTC(2026, 10, 30, 7, 5, 0)
    const { lines } = await draw(
      page(
        {
          summary: summaryOf({
            running: true,
            turns: [turnRow({ outcome: "running", startedAt: start, endedAt: undefined })],
          }),
          status: statusOf(),
          now: start + 65_000,
        },
        WIDE,
      ),
      WIDE,
    )
    expect(lines.find((line) => line.includes("07:05:00"))).toContain("1m 5s")
  })

  test("a long list shows a window that keeps the selected turn in view", async () => {
    const size = { width: 100, height: 24 }
    const { lines } = await draw(
      page({ summary: summaryOf({ turns: turnsAt(40) }), status: statusOf() }, size, 30),
      size,
    )
    const rows = lines.filter((line) => /07:05:\d\d/.test(line))
    expect(rows.some((line) => line.includes("›") && line.includes("07:05:30"))).toBe(true)
    expect(rows.length).toBeGreaterThanOrEqual(3)
    const label = lines.find((line) => /\d+–\d+ of 40/.test(line))
    expect(label).toBeDefined()
    // The rows are consecutive: nothing is squashed out of the middle.
    const seconds = rows.map((line) => Number(/07:05:(\d\d)/.exec(line)?.[1]))
    expect(seconds.every((value, index) => index === 0 || value === (seconds[index - 1] ?? 0) + 1)).toBe(true)
    expect(lines.some((line) => line.trim().startsWith("↑↓ select"))).toBe(true)
  })

  test("a terminal that is too short clips the end of the list, not the help line", async () => {
    const size = { width: 100, height: 16 }
    const { lines } = await draw(page({ summary: summaryOf({ turns: turnsAt(10) }), status: statusOf() }, size), size)
    expect(lines.some((line) => line.trim().startsWith("↑↓ select"))).toBe(true)
  })

  test("trouble is called out: errors, delivery and why the plugin is off", async () => {
    const trouble = await draw(
      page(
        {
          summary: summaryOf({ totals: { ...summaryOf().totals, failedTurns: 1, stepErrors: 2, toolErrors: 1 } }),
          status: statusOf({
            state: "unreachable",
            message: "Cannot reach http://localhost:3000",
            delivery: { queuedSpans: 7, sentSpans: 0, droppedSpans: 0, failedSpans: 0, retries: 3 },
          }),
        },
        WIDE,
      ),
      WIDE,
    )
    const text = trouble.lines.map((line) => line.trim())
    expect(text).toContain("1 failed turn · 2 model call errors · 1 tool error")
    expect(text).toContain("7 spans waiting")
    expect(text).toContain("Cannot reach http://localhost:3000")
    expect(colorOf(trouble.spans, "1 failed turn")).toEqual(rgb(palette.error))
    expect(colorOf(trouble.spans, "can't reach Langfuse")).toEqual(rgb(palette.warning))

    const off = await draw(
      page(
        {
          summary: null,
          status: statusOf({
            state: "disabled",
            message: "Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.",
          }),
        },
        WIDE,
      ),
      WIDE,
    )
    expect(off.lines.map((line) => line.trim())).toContain(
      "Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.",
    )
  })

  test("says so when there is nothing to show yet", async () => {
    const empty = await draw(page({ summary: null, status: statusOf() }, WIDE), WIDE)
    expect(empty.lines.map((line) => line.trim())).toContain("No turns have been recorded for this session yet.")
    const waiting = await draw(page({ summary: undefined, status: undefined, unavailable: true }, WIDE), WIDE)
    expect(waiting.lines.map((line) => line.trim())).toContain("Waiting for the Langfuse plugin on the server…")
    const loading = await draw(page({ summary: undefined, status: undefined }, WIDE), WIDE)
    expect(nonEmpty(loading.lines).join(" ")).not.toContain("No turns")
  })

  test("a narrow terminal drops columns and shortens text, but keeps the turns readable", async () => {
    const { lines } = await draw(
      page({ summary: summaryOf({ turns: turnsAt(3) }), status: statusOf() }, NARROW),
      NARROW,
    )
    const header = lines.find((line) => line.includes("time"))
    expect(header).toBeDefined()
    expect(header).toContain("tokens")
    expect(header).not.toContain("models")
    expect(header).not.toContain("cost")
    expect(lines.filter((line) => line.includes("07:05:0"))).toHaveLength(3)
    expect(lines.every((line) => line.length <= NARROW.width)).toBe(true)
    // Long lines are cut with an ellipsis instead of running off the screen.
    expect(lines.some((line) => line.includes("…"))).toBe(true)
  })
})
