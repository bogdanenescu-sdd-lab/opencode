import { describe as group, expect, test } from "bun:test"
import type { Policy } from "../../shared/policy.js"
import { describe, evaluate, type ProviderInput } from "./domain.js"

const provider = (id: string, settings: Record<string, unknown> = {}, modelIDs: string[] = ["m"]): ProviderInput => ({
  id,
  settings,
  models: modelIDs.map((modelID) => ({ id: modelID.replace(/^(eu|us|global)\./, ""), modelID })),
})

group("evaluate", () => {
  test("keeps the providers the policy allows and hides every other one", () => {
    const policy: Policy = { providers: { local: { rule: "trusted" }, mistral: { rule: "trusted" } } }
    expect(evaluate(policy, [provider("local"), provider("anthropic"), provider("mistral")])).toEqual({
      hidden: [{ providerID: "anthropic", reason: "not in the EU residency policy" }],
    })
  })

  test("hides everything under an empty policy", () => {
    expect(evaluate({ providers: {} }, [provider("local")]).hidden.map((item) => item.providerID)).toEqual(["local"])
  })

  group("amazon-bedrock", () => {
    const policy: Policy = { providers: { "amazon-bedrock": { rule: "amazon-bedrock" } } }

    test("hides the provider when it would send requests outside the EU regions", () => {
      expect(evaluate(policy, [provider("amazon-bedrock", { region: "us-east-1" })]).hidden).toEqual([
        { providerID: "amazon-bedrock", reason: "region us-east-1 is not an approved EU region" },
      ])
      // London is in Europe but not in the EU, so it needs adding to `regions` on purpose.
      expect(evaluate(policy, [provider("amazon-bedrock", { region: "eu-west-2" })]).hidden).toHaveLength(1)
    })

    test("in an EU region, keeps regional models and eu. profiles and hides the rest", () => {
      const bedrock = provider("amazon-bedrock", { region: "eu-central-1" }, [
        "anthropic.claude-sonnet-4-5-v1:0",
        "eu.anthropic.claude-sonnet-4-5-v1:0",
        "global.anthropic.claude-sonnet-4-5-v1:0",
        "us.amazon.nova-pro-v1:0",
      ])
      expect(evaluate(policy, [bedrock]).hidden).toEqual([
        {
          providerID: "amazon-bedrock",
          modelID: "anthropic.claude-sonnet-4-5-v1:0",
          reason: "the global. inference profile may process outside the EU",
        },
        {
          providerID: "amazon-bedrock",
          modelID: "amazon.nova-pro-v1:0",
          reason: "the us. inference profile may process outside the EU",
        },
      ])
    })

    test("uses the policy's own regions when it lists them", () => {
      const london: Policy = { providers: { "amazon-bedrock": { rule: "amazon-bedrock", regions: ["eu-west-2"] } } }
      expect(evaluate(london, [provider("amazon-bedrock", { region: "eu-west-2" })]).hidden).toEqual([])
      expect(evaluate(london, [provider("amazon-bedrock", { region: "eu-central-1" })]).hidden).toHaveLength(1)
    })
  })
})

group("google-vertex", () => {
  const policy: Policy = { providers: { "google-vertex": { rule: "google-vertex" } } }

  test("keeps a provider in an EU location and hides one that may process anywhere", () => {
    expect(evaluate(policy, [provider("google-vertex", { location: "europe-west4" })]).hidden).toEqual([])
    expect(evaluate(policy, [provider("google-vertex", { location: "global" })]).hidden).toEqual([
      { providerID: "google-vertex", reason: "location global is not an approved EU location" },
    ])
  })

  test("uses the policy's own locations when it lists them", () => {
    const london: Policy = { providers: { "google-vertex": { rule: "google-vertex", locations: ["europe-west2"] } } }
    expect(evaluate(london, [provider("google-vertex", { location: "europe-west2" })]).hidden).toEqual([])
    expect(evaluate(london, [provider("google-vertex", { location: "eu" })]).hidden).toHaveLength(1)
  })
})

group("describe", () => {
  test("lists each hidden provider or model with its reason", () => {
    expect(
      describe([
        { providerID: "anthropic", reason: "not in the EU residency policy" },
        {
          providerID: "amazon-bedrock",
          modelID: "nova",
          reason: "the us. inference profile may process outside the EU",
        },
      ]),
    ).toBe(
      "anthropic: not in the EU residency policy; amazon-bedrock/nova: the us. inference profile may process outside the EU",
    )
    expect(describe([])).toBe("")
  })
})
