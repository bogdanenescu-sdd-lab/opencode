import { describe, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Report } from "../../rpc.js"
import { SkillsPage, type Palette } from "./page.js"

const palette: Palette = {
  base: RGBA.fromHex("#ffffff"),
  muted: RGBA.fromHex("#888888"),
  warning: RGBA.fromHex("#ddaa00"),
  error: RGBA.fromHex("#ee3333"),
}

const report: Report = {
  summary: "3 skills, 1 to look at, ~30 tokens listed",
  total: 3,
  offered: 3,
  listedTokens: 30,
  listedChars: 120,
  budgetChars: 8_000,
  rows: [
    {
      id: "asked",
      name: "asked",
      description: "Old style skill.",
      location: "/repo/.opencode/skills/asked/SKILL.md",
      facts: ["~4 tokens listed, ~1 when loaded"],
      notes: ['"effort" is not applied'],
    },
    {
      id: "deploy",
      name: "deploy",
      description: "Deploys the app.",
      location: "/repo/.opencode/skills/deploy/SKILL.md",
      facts: ["~5 tokens listed, ~20 when loaded"],
      notes: [],
      installed: { scope: "project", source: "https://git/acme.git", installedAt: "2026-11-30T12:00:00.000Z" },
    },
    {
      id: "verify",
      name: "Verify",
      description: "Checks that a change really works.",
      location: "built in or from a plugin",
      facts: ["~9 tokens listed, ~343 when loaded"],
      notes: [],
    },
  ],
}

async function draw(props: Partial<Parameters<typeof SkillsPage>[0]>, size: { width: number; height: number }) {
  const app = await testRender(() => <SkillsPage palette={palette} selected={0} size={size} {...props} />, size)
  try {
    await app.renderOnce()
    return app
      .captureCharFrame()
      .split("\n")
      .map((line) => line.trimEnd())
  } finally {
    app.renderer.destroy()
  }
}

describe("SkillsPage", () => {
  test("shows the totals, every skill with its mark, and the selected skill's details", async () => {
    const lines = await draw({ report, selected: 0 }, { width: 110, height: 30 })
    const text = lines.join("\n")
    expect(text).toContain(
      "3 skills · 3 offered to the model · 1 to look at · ~30 tokens listed (120 of 8000 characters)",
    )
    expect(lines.find((line) => line.includes("asked") && line.includes("Old style skill."))).toContain("›!")
    expect(lines.find((line) => line.includes("Deploys the app."))).toContain(" · deploy")
    // Descriptions line up in a column after the IDs.
    const column = (text: string) => lines.find((line) => line.includes(text))?.indexOf(text)
    expect(column("Old style skill.")).toBe(column("Deploys the app."))
    expect(text).toContain('! "effort" is not applied')
    expect(text).toContain("↑↓ select · u update · x remove · r refresh · esc back")
  })

  test("shows how the selected skill was installed, and a message", async () => {
    const text = (
      await draw({ report, selected: 1, message: "Press x again to remove deploy." }, { width: 110, height: 30 })
    ).join("\n")
    expect(text).toContain("Installed with /skill from https://git/acme.git (project)")
    expect(text).toContain("Press x again to remove deploy.")
  })

  test("fits a narrow terminal without breaking lines", async () => {
    const lines = await draw({ report, selected: 2 }, { width: 44, height: 24 })
    expect(lines.every((line) => line.length <= 44)).toBe(true)
    expect(lines.join("\n")).toContain("verify (Verify)")
  })

  test("says when the report hasn't come, or why", async () => {
    expect((await draw({}, { width: 80, height: 20 })).join("\n")).toContain("Reading skills…")
    expect(
      (await draw({ error: "The skills plugin did not answer." }, { width: 80, height: 20 })).join("\n"),
    ).toContain("The skills plugin did not answer.")
  })
})
