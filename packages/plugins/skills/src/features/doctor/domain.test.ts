import { describe, expect, test } from "bun:test"
import { parseSkill } from "../catalog/domain.js"
import { doctorReport, type DoctorInput } from "./domain.js"

const doctorText = (value: DoctorInput) => doctorReport(value).text

const skill = (id: string, text: string, path = `/repo/.opencode/skills/${id}/SKILL.md`) =>
  parseSkill({ id, path, text })

const input = (overrides: Partial<DoctorInput> = {}): DoctorInput => ({
  skills: [],
  applied: new Set(["arguments", "context", "paths", "model"]),
  budget: { maxDescriptionChars: 1_536, budgetChars: 8_000 },
  uses: () => 0,
  noCommand: new Set(),
  managed: new Set(),
  unknownRules: () => [],
  ...overrides,
})

describe("doctorReport", () => {
  test("says when nothing is wrong, with the list's cost", () => {
    const report = doctorText(input({ skills: [skill("fix", "---\ndescription: Fixes bugs.\n---\nBody text.\n")] }))
    expect(report).toBe(
      [
        "Skills doctor: 1 skills, 1 offered to the model. Their descriptions take ~3 tokens (11 of 8000 characters).",
        "No problems found.",
        "- fix (/repo/.opencode/skills/fix/SKILL.md): ~3 tokens listed, ~3 when loaded",
      ].join("\n"),
    )
  })

  test("sums the report up in one line", () => {
    expect(doctorReport(input({ skills: [skill("quiet", "No frontmatter.\n")] })).summary).toBe(
      "1 skills, 1 to look at, ~0 tokens listed",
    )
  })

  test("lists each skill's problems under it", () => {
    const report = doctorText(
      input({
        skills: [
          skill("old", "---\ndescription: Old.\neffort: high\nmodel: lmstudio/x\nfancy: 1\n---\n"),
          skill("quiet", "No frontmatter.\n"),
          skill("review", "---\ndescription: Reviews.\n---\n"),
          skill("mcp", "---\ndescription: Uses MCP.\nallowed-tools: mcp__x__y\n---\n"),
        ],
        noCommand: new Set(["review"]),
        unknownRules: (spec) => spec.allowedTools,
      }),
    )
    expect(report).toContain("4 with something to look at:")
    expect(report).toContain(
      '  - "effort" is not applied\n  - unknown field "fancy"\n  - "model" only applies with "context: fork"',
    )
    expect(report).toContain("  - no description, so the model is never offered it")
    expect(report).toContain("  - no /review command: another command has the name")
    expect(report).toContain('  - tool rule "mcp__x__y" names a tool the plugin doesn\'t know')
  })

  test("shows how a skill is offered and run", () => {
    const report = doctorText(
      input({
        skills: [
          skill("audit", "---\ndescription: Audits.\ncontext: fork\nbackground: false\neffort: high\n---\n"),
          skill("secret", "---\ndescription: Secret.\ndisable-model-invocation: true\n---\n"),
          skill("ts", "---\ndescription: TS.\npaths: [src/**/*.ts]\n---\n"),
          skill("debug", "---\ndescription: Debugs.\n---\n", "skill://debug/SKILL.md"),
        ],
        managed: new Set(["audit"]),
      }),
    )
    expect(report).toContain(
      "- audit (/repo/.opencode/skills/audit/SKILL.md): runs as a subagent, waited for; company-managed",
    )
    expect(report).toContain('effort high, on models with a "high" variant')
    expect(report).toContain("- secret (/repo/.opencode/skills/secret/SKILL.md): only by /command;")
    expect(report).toContain("offered once a file matches src/**/*.ts")
    expect(report).toContain("- debug (built in or from a plugin):")
  })

  test("names the skills that lose their description to the budget", () => {
    const report = doctorText(
      input({
        skills: [
          skill("a", `---\ndescription: ${"a".repeat(60)}\n---\n`),
          skill("b", `---\ndescription: ${"b".repeat(60)}\n---\n`),
        ],
        budget: { maxDescriptionChars: 1_536, budgetChars: 80 },
        uses: (id) => (id === "a" ? 3 : 0),
      }),
    )
    expect(report).toContain("- b (/repo/.opencode/skills/b/SKILL.md): ~0 tokens listed")
    expect(report).toContain("  - its description is left out of the list to stay within budget")
    expect(report).not.toMatch(/- a .*\n  - its description is left out/)
  })
})
