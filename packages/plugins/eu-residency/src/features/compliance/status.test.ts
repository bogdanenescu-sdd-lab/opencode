import { describe, expect, test } from "bun:test"
import { parsePolicy } from "../../shared/policy.js"
import type { AzureLookup } from "../azure/domain.js"
import { hostProblem } from "../guard/host.js"
import { residencyStatus, type ResidencyState } from "./status.js"

const policy = parsePolicy(
  "/etc/opencode/eu-residency.jsonc",
  JSON.stringify({
    providers: {
      local: { rule: "host", private: true },
      mistral: { rule: "trusted", evidence: "https://legal.example/dpa/mistral" },
      "amazon-bedrock": { rule: "amazon-bedrock" },
      "google-vertex": { rule: "google-vertex" },
      azure: { rule: "azure" },
    },
  }),
)

const provider = (id: string, settings: Record<string, unknown> = {}) => ({
  id,
  settings,
  models: [{ id: "m", modelID: "m" }],
})

const state = (extra: Partial<ResidencyState> = {}): ResidencyState => ({
  result: policy,
  sha256: "abc",
  providers: [],
  hidden: [],
  azure: () => undefined,
  egress: [],
  egressDays: 30,
  ...extra,
})

describe("residencyStatus", () => {
  test("names where each offered provider processes, as far as the plugin checked it", () => {
    const azure = new Map<string, AzureLookup>([
      ["acme-ai", { status: "found", inventory: { location: "swedencentral", deployments: [] } }],
    ])
    const status = residencyStatus(
      state({
        providers: [
          provider("local", { baseURL: "http://user:secret@192.168.1.20:8888/v1?key=x" }),
          provider("mistral"),
          provider("amazon-bedrock", { region: "eu-central-1" }),
          provider("google-vertex", { location: "europe-west4" }),
          provider("azure", { resourceName: "acme-ai" }),
          provider("openai"),
        ],
        hidden: [{ providerID: "openai", reason: "not in the EU residency policy" }],
        azure: (resource) => azure.get(resource),
      }),
    )
    expect(status.state).toBe("on")
    expect(status.settings).toEqual({ path: "/etc/opencode/eu-residency.jsonc", sha256: "abc" })
    expect(status.recipients.map((item) => [item.name, item.location, item.evidence])).toEqual([
      ["local", "host 192.168.1.20:8888", undefined],
      ["mistral", "not checked by the plugin; see the evidence", "https://legal.example/dpa/mistral"],
      ["amazon-bedrock", "AWS region eu-central-1", undefined],
      ["google-vertex", "Google Cloud location europe-west4", undefined],
      ["azure", "Azure region swedencentral (resource acme-ai)", undefined],
    ])
    // Never the credentials or query of an endpoint.
    expect(JSON.stringify(status)).not.toContain("secret")
    expect(status.facts).toContainEqual({
      label: "Hidden by the policy",
      value: "openai (not in the EU residency policy)",
    })
  })

  test("a hidden provider's reason names its host only, never credentials", () => {
    const hidden = provider("local", { baseURL: "https://user:secret@llm.example.com/v1?key=token" })
    const status = residencyStatus(
      state({
        providers: [hidden],
        hidden: [{ providerID: "local", reason: hostProblem({ private: true }, hidden.settings.baseURL) ?? "" }],
      }),
    )
    expect(status.facts).toContainEqual({
      label: "Hidden by the policy",
      value: "local (its endpoint llm.example.com is not an approved address)",
    })
    expect(JSON.stringify(status)).not.toMatch(/secret|token/)
  })

  test("sums the egress record by host, and says when requests reached hidden models", () => {
    const row = { providerID: "local", modelID: "m", host: "192.168.1.20:8888", count: 3, first: 0, last: 1 }
    const status = residencyStatus(
      state({ egress: [row, { ...row, count: 2 }, { ...row, modelID: "x", count: 1, flagged: "hidden" }] }),
    )
    expect(status.facts).toContainEqual({
      label: "Model requests to 192.168.1.20:8888, last 30 days",
      value: "6 (local/m, local/x)",
    })
    expect(status.problem).toBe("1 requests in the last 30 days went to models the policy hides: local/x")
  })

  test("off and unreadable policies are reported as such", () => {
    expect(residencyStatus(state({ result: { status: "off" } })).state).toBe("off")
    const invalid = residencyStatus(
      state({ result: { status: "invalid", path: "/etc/opencode/eu-residency.jsonc", error: "bad" } }),
    )
    expect(invalid).toMatchObject({ state: "invalid", problem: expect.stringContaining("every model is hidden") })
  })
})
