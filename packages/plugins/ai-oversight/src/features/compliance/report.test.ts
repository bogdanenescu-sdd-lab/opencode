import { describe, expect, test } from "bun:test"
import type { ComplianceStatus } from "../../shared/compliance.js"
import { parseSettings } from "../../shared/settings.js"
import { evidenceFiles, modelRows, riskInputs, stateOf, type ControlEntry, type ReportInput } from "./report.js"
import { aiOversightStatus } from "./status.js"

const blank = { facts: [], recipients: [], retention: [], measures: [] }
const status = (control: string, extra: Partial<ComplianceStatus> = {}): ComplianceStatus => ({
  version: 1,
  control,
  state: "on",
  ...blank,
  ...extra,
})
const answered = (plugin: string, value: ComplianceStatus): ControlEntry => ({
  plugin,
  name: value.control,
  availability: { kind: "answered", status: value },
})

const residency = answered(
  "opencode.eu-residency",
  status("EU residency", {
    settings: { path: "/etc/opencode/eu-residency.jsonc", sha256: "abc" },
    recipients: [
      {
        name: "mistral",
        data: "prompts",
        location: "not checked by the plugin; see the evidence",
        evidence: "https://dpa",
      },
    ],
    measures: ["Providers outside the policy hidden"],
  }),
)

const input = (controls: readonly ControlEntry[], extra: Partial<ReportInput> = {}): ReportInput => ({
  generated: "2026-12-02T10:00:00.000Z",
  opencode: { version: "2.4.3", channel: "sdd-release" },
  location: "/work/app",
  controls,
  models: [
    { providerID: "mistral", id: "large", name: "Mistral Large" },
    { providerID: "openai", id: "model-b", name: "From a user's config" },
  ],
  ...extra,
})

describe("stateOf", () => {
  test("never reports a control that isn't there as off", () => {
    const entry = (availability: ControlEntry["availability"]) => ({ plugin: "p", name: "P", availability })
    expect(stateOf(entry({ kind: "not installed" }))).toBe("not installed, or not loaded yet")
    expect(stateOf(entry({ kind: "failed", error: "boom" }))).toBe("failed to load: boom")
    expect(stateOf(entry({ kind: "no answer", error: "RPC not found" }))).toContain("may still be loading")
    expect(stateOf(entry({ kind: "answered", status: status("P", { state: "off" }) }))).toBe("off")
  })
})

describe("modelRows", () => {
  test("joins each offered model to where its provider processes, and flags providers outside the policy", () => {
    expect(modelRows(input([residency]))).toEqual([
      {
        model: "mistral/large",
        name: "Mistral Large",
        location: "not checked by the plugin; see the evidence",
        evidence: "https://dpa",
        finding: false,
      },
      {
        model: "openai/model-b",
        name: "From a user's config",
        location: "provider not in the EU residency policy",
        evidence: "",
        finding: true,
      },
    ])
  })

  test("without EU residency on, nothing is claimed about where models process", () => {
    expect(modelRows(input([]))[0].location).toBe("not checked: EU residency is not on")
  })
})

describe("riskInputs", () => {
  test("follows from the controls' states", () => {
    const items = riskInputs(
      input(
        [
          residency,
          answered("opencode.data-protection", status("Data protection", { state: "off" })),
          { plugin: "opencode.audit-trail", name: "Audit trail", availability: { kind: "not installed" } },
          answered(
            "opencode.langfuse",
            status("Langfuse tracing", {
              recipients: [
                {
                  name: "Langfuse at us.cloud.langfuse.com",
                  data: "traces",
                  location: "the Langfuse Cloud US data region, outside the EU",
                },
              ],
            }),
          ),
        ],
        { acknowledged: false },
      ),
    )
    expect(items).toContain("openai/model-b is offered although its provider is not in the EU residency policy.")
    expect(items.some((item) => item.startsWith("Data protection is off"))).toBe(true)
    expect(items).toContain(
      "Audit trail: not installed, or not loaded yet. Its control can't be relied on until this is resolved.",
    )
    expect(items).toContain(
      "Langfuse at us.cloud.langfuse.com stores data the Langfuse Cloud US data region, outside the EU.",
    )
    expect(items.some((item) => item.includes("--auto"))).toBe(true)
    expect(items.some((item) => item.includes("not acknowledged"))).toBe(true)
  })

  test("personal data that is not masked, and tool output that is not screened, are points to weigh", () => {
    for (const [label, value] of [
      ["Personal data", "not looked for"],
      ["Personal data", "email, phone: found and logged, but sent unchanged"],
      ["Tool output that looks like instructions to an AI", "not screened"],
    ])
      expect(
        riskInputs(
          input([answered("opencode.data-protection", status("Data protection", { facts: [{ label, value }] }))]),
        ),
      ).toContain(`Data protection: ${label}: ${value}.`)
    const masked = { label: "Personal data", value: "email: masked before each request reaches the model" }
    expect(
      riskInputs(input([answered("opencode.data-protection", status("Data protection", { facts: [masked] }))])).join(
        " ",
      ),
    ).not.toContain("Personal data")
  })

  test("a provider approved without recorded evidence is a point to weigh", () => {
    const bare = answered(
      "opencode.eu-residency",
      status("EU residency", {
        recipients: [{ name: "scaleway", data: "prompts", location: "not checked by the plugin; see the evidence" }],
      }),
    )
    expect(riskInputs(input([bare]))).toContain(
      "scaleway is approved in the EU residency policy without recorded evidence.",
    )
  })

  test("parts of a control that are off, and a missing EU profile, are points to weigh", () => {
    const items = riskInputs(
      input([
        answered(
          "opencode.data-protection",
          status("Data protection", { facts: [{ label: "Session retention", value: "off" }] }),
        ),
        answered(
          "opencode.ai-oversight",
          status("AI oversight", { facts: [{ label: "System configuration (EU profile)", value: "none installed" }] }),
        ),
      ]),
    )
    expect(items).toContain("Data protection: Session retention: off.")
    expect(items.some((item) => item.includes("EU profile's settings"))).toBe(true)
  })
})

describe("evidenceFiles", () => {
  test("fills facts from OpenCode and leaves what only the controller knows to fill", () => {
    const files = evidenceFiles(input([residency]))
    expect(Object.keys(files)).toEqual([
      "system-description.md",
      "record-of-processing.md",
      "dpia-inputs.md",
      "controls.json",
    ])
    expect(files["system-description.md"]).toContain(
      "| EU residency | on | /etc/opencode/eu-residency.jsonc (SHA-256 abc) |",
    )
    expect(files["record-of-processing.md"]).toContain(
      "| mistral | prompts | not checked by the plugin; see the evidence | https://dpa |",
    )
    expect(files["record-of-processing.md"]).toContain("- Lawful basis: _To be completed by the controller._")
    for (const text of Object.values(files)) expect(text).not.toMatch(/\bis compliant\b/)
    expect(JSON.parse(files["controls.json"]).controls[0].plugin).toBe("opencode.eu-residency")
  })
})

describe("aiOversightStatus", () => {
  const parse = (text: string) => parseSettings("/etc/opencode/ai-oversight.jsonc", text, { HOME: "/home/ana" })
  const system = { path: "/etc/opencode/opencode.jsonc", sha256: "def", euProfile: true }

  test("reports each control and the EU profile", () => {
    const value = aiOversightStatus(
      parse('{ "notice": {}, "highImpact": { "rules": [{ "action": "shell", "resource": "git push *" }] } }'),
      "abc",
      system,
      "linux",
    )
    expect(value.facts).toContainEqual({
      label: "System configuration (EU profile)",
      value: "/etc/opencode/opencode.jsonc, this fork's EU profile, SHA-256 def",
    })
    expect(value.facts).toContainEqual({ label: "Approval of high-impact actions", value: "shell git push *" })
    expect(value.facts).toContainEqual({ label: "AI-assisted commits", value: "off" })
  })

  test("doesn't claim commit marking on Windows", () => {
    const value = aiOversightStatus(parse('{ "commitTrailer": {} }'), undefined, undefined, "win32")
    expect(value.measures.join(" ")).not.toContain("Commits")
  })
})
