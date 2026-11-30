import { describe, expect, test } from "bun:test"
import type { ReportRow } from "../../rpc.js"
import { actionFor, detailLines, fit, headline, markOf, moveSelection, visibleRange } from "./domain.js"

const row = (overrides: Partial<ReportRow> = {}): ReportRow => ({
  id: "deploy",
  name: "deploy",
  description: "Deploys the app.",
  location: "/repo/.opencode/skills/deploy/SKILL.md",
  facts: ["~4 tokens listed, ~20 when loaded"],
  notes: [],
  ...overrides,
})

describe("selection", () => {
  test("keeps the selected row in view", () => {
    expect(visibleRange(0, 50, 10)).toEqual({ start: 0, end: 10 })
    expect(visibleRange(25, 50, 10)).toEqual({ start: 20, end: 30 })
    expect(visibleRange(49, 50, 10)).toEqual({ start: 40, end: 50 })
    expect(visibleRange(2, 3, 10)).toEqual({ start: 0, end: 3 })
  })

  test("moves within the rows", () => {
    expect([moveSelection(0, -1, 5), moveSelection(4, 1, 5), moveSelection(2, 1, 5), moveSelection(3, 0, 0)]).toEqual([
      0, 4, 3, 0,
    ])
  })
})

describe("text", () => {
  test("the headline counts skills, problems and the list's cost", () => {
    expect(
      headline({
        summary: "",
        total: 2,
        offered: 1,
        listedTokens: 12,
        listedChars: 48,
        budgetChars: 8_000,
        rows: [row(), row({ id: "old", notes: ['"effort" is not applied'] })],
      }),
    ).toBe("2 skills · 1 offered to the model · 1 to look at · ~12 tokens listed (48 of 8000 characters)")
  })

  test("details show where a skill is from, how it is installed, and its problems", () => {
    expect(markOf(row())).toBe("·")
    expect(markOf(row({ notes: ["x"] }))).toBe("!")
    expect(
      detailLines(
        row({
          name: "Deploy",
          notes: ['"effort" is not applied'],
          installed: { scope: "user", source: "https://git/acme.git", installedAt: "2026-11-30" },
        }),
      ),
    ).toEqual([
      "deploy (Deploy) · /repo/.opencode/skills/deploy/SKILL.md",
      "Deploys the app.",
      "Installed with /skill from https://git/acme.git (user), 2026-11-30",
      "~4 tokens listed, ~20 when loaded",
      '! "effort" is not applied',
    ])
  })

  test("fit cuts long lines", () => {
    expect(fit("a  b\n  c", 10)).toBe("a  b c")
    expect(fit("abcdefghij", 5)).toBe("abcd…")
  })
})

describe("actionFor", () => {
  test("only skills /skill installed can be updated or removed, in their own scope", () => {
    expect(actionFor(row(), "update")).toEqual({
      ok: false,
      message: "deploy wasn't installed with /skill, so it can't be updated here.",
    })
    const installed = row({ installed: { scope: "user", source: "s", installedAt: "t" } })
    expect(actionFor(installed, "update")).toEqual({ ok: true, text: "update deploy" })
    expect(actionFor(installed, "remove")).toEqual({ ok: true, text: "remove deploy --user" })
    expect(actionFor(undefined, "remove").ok).toBe(false)
  })
})
