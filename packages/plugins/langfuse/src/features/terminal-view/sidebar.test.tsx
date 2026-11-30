import { describe, expect, test } from "bun:test"
import { colorOf, draw, palette, rgb, statusOf, summaryOf, turnRow, viewOf } from "../../../test/terminal-view.js"
import { SidebarSection } from "./sidebar.js"

const section = (input: Parameters<typeof viewOf>[0]) => () => <SidebarSection palette={palette} view={viewOf(input)} />
const SIZE = { width: 34, height: 14 }
const text = (lines: string[]) => lines.filter((line) => line !== "")

describe("SidebarSection", () => {
  test("says when the figures are read back from Langfuse", async () => {
    const { lines } = await draw(section({ summary: summaryOf({ source: "history" }), status: statusOf() }), SIZE)
    expect(lines.map((line) => line.trim())).toContain("from Langfuse history")
  })

  test("shows the connection, what the session has used and the time to first token", async () => {
    const { lines } = await draw(section({ summary: summaryOf(), status: statusOf() }), SIZE)
    expect(text(lines)).toEqual([
      "Langfuse",
      "connected, Langfuse 4.88.0",
      "5 turns · 12 model calls",
      "12k in · 1.1k out",
      "1m 20s",
      "120 ms to first token",
    ])
  })

  test("adds the cost only when there was one, and singular counts read naturally", async () => {
    const { lines } = await draw(
      section({
        summary: summaryOf({ totals: { ...summaryOf().totals, turns: 1, steps: 1, cost: 0.0042, durationMs: 4_200 } }),
        status: statusOf(),
      }),
      SIZE,
    )
    expect(text(lines)).toContain("1 turn · 1 model call")
    expect(text(lines)).toContain("4.2s · $0.0042")
  })

  test("a running turn counts up from its start", async () => {
    const { lines, spans } = await draw(
      section({
        summary: summaryOf({ running: true, turns: [turnRow({ outcome: "running", startedAt: 1_000 })] }),
        status: statusOf(),
        now: 13_000,
      }),
      SIZE,
    )
    expect(text(lines)).toContain("▶ running 12s")
    expect(colorOf(spans, "▶ running 12s")).toEqual(rgb(palette.ok))
  })

  test("errors and delivery trouble are called out in their own colours", async () => {
    const { lines, spans } = await draw(
      section({
        summary: summaryOf({ totals: { ...summaryOf().totals, stepErrors: 1, toolErrors: 2, failedTurns: 1 } }),
        status: statusOf({ delivery: { queuedSpans: 0, sentSpans: 3, droppedSpans: 120, failedSpans: 0, retries: 0 } }),
      }),
      SIZE,
    )
    expect(text(lines)).toContain("4 errors")
    expect(colorOf(spans, "4 errors")).toEqual(rgb(palette.error))
    expect(text(lines)).toContain("120 spans dropped")
    expect(colorOf(spans, "120 spans dropped")).toEqual(rgb(palette.warning))
  })

  test("the connection line takes the colour of what it says", async () => {
    const colors = async (state: "connected" | "unreachable" | "unauthorized" | "connecting") => {
      const { spans, lines } = await draw(section({ summary: summaryOf(), status: statusOf({ state }) }), SIZE)
      return { lines, spans }
    }
    expect(colorOf((await colors("connected")).spans, "connected, Langfuse")).toEqual(rgb(palette.ok))
    const down = await colors("unreachable")
    expect(text(down.lines)).toContain("can't reach Langfuse")
    expect(colorOf(down.spans, "can't reach Langfuse")).toEqual(rgb(palette.warning))
    const refused = await colors("unauthorized")
    expect(colorOf(refused.spans, "API keys refused")).toEqual(rgb(palette.error))
    expect(colorOf((await colors("connecting")).spans, "connecting…")).toEqual(rgb(palette.muted))
  })

  test("when the plugin is off it says why", async () => {
    const { lines } = await draw(
      section({
        summary: null,
        status: statusOf({
          state: "disabled",
          message: "Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.",
        }),
      }),
      SIZE,
    )
    expect(text(lines).slice(0, 2)).toEqual(["Langfuse", "off"])
    expect(text(lines).join(" ")).toContain("LANGFUSE_PUBLIC_KEY")
  })

  test("a session with no turns yet shows only the connection", async () => {
    const { lines } = await draw(section({ summary: null, status: statusOf() }), SIZE)
    expect(text(lines)).toEqual(["Langfuse", "connected, Langfuse 4.88.0"])
  })

  test("draws nothing until the plugin has answered, or when it cannot", async () => {
    expect(text((await draw(section({ summary: undefined, status: undefined }), SIZE)).lines)).toEqual([])
    expect(
      text((await draw(section({ summary: summaryOf(), status: statusOf(), unavailable: true }), SIZE)).lines),
    ).toEqual([])
  })

  test("stays inside a narrow sidebar", async () => {
    const { lines } = await draw(section({ summary: summaryOf(), status: statusOf() }), { width: 26, height: 12 })
    expect(text(lines).every((line) => line.length <= 26)).toBe(true)
    expect(text(lines)[0]).toBe("Langfuse")
  })
})
