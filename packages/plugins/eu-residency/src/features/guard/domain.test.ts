import { describe as group, expect, test } from "bun:test"
import type { Policy } from "../../shared/policy.js"
import { azureResources, describe, evaluate, providerProblem, type ProviderInput } from "./domain.js"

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

group("azure", () => {
  const policy: Policy = { providers: { azure: { rule: "azure" } } }
  const azure = provider("azure", { baseURL: "https://contoso-eu.openai.azure.com/openai" }, ["gpt-5", "gpt-5-mini"])

  test("checks the resource named by the provider's endpoint against what Azure reported", () => {
    const lookups = new Map([
      [
        "contoso-eu",
        {
          status: "found" as const,
          inventory: {
            location: "swedencentral",
            deployments: [
              { name: "gpt-5", type: "DataZoneStandard" },
              { name: "gpt-5-mini", type: "GlobalStandard" },
            ],
          },
        },
      ],
    ])
    expect(evaluate(policy, [azure], (resource) => lookups.get(resource)).hidden).toEqual([
      {
        providerID: "azure",
        modelID: "gpt-5-mini",
        reason: "its GlobalStandard deployment may process outside the EU",
      },
    ])
  })

  test("hides the provider before anything is known about its resource", () => {
    expect(evaluate(policy, [azure]).hidden.map((item) => item.reason)).toEqual([
      "its Azure deployments are not checked yet",
    ])
    expect(evaluate(policy, [provider("azure")]).hidden.map((item) => item.reason)).toEqual([
      "its Azure resource name is not set, so its deployments cannot be checked",
    ])
  })

  test("lists the Azure resources to check, only for providers under the azure rule", () => {
    expect(
      azureResources({ providers: { azure: { rule: "azure" }, other: { rule: "trusted" } } }, [
        azure,
        provider("other", { resourceName: "contoso-other" }),
        provider("azure-2", { resourceName: "not-in-policy" }),
      ]),
    ).toEqual(["contoso-eu"])
  })
})

group("providerProblem", () => {
  test("decides from settings alone, before any model exists", () => {
    const policy: Policy = {
      providers: {
        local: { rule: "trusted" },
        "amazon-bedrock": { rule: "amazon-bedrock" },
        "google-vertex": { rule: "google-vertex" },
        ollama: { rule: "host", private: true },
      },
    }
    expect([
      providerProblem(policy, { id: "ollama", settings: { baseURL: "http://127.0.0.1:11434/v1" } }),
      providerProblem(policy, { id: "ollama", settings: { baseURL: "https://ollama.example.com/v1" } }),
      providerProblem(policy, { id: "local", settings: {} }),
      providerProblem(policy, { id: "anthropic", settings: {} }),
      providerProblem(policy, { id: "amazon-bedrock", settings: { region: "eu-west-1" } }),
      providerProblem(policy, { id: "amazon-bedrock", settings: {} }),
      providerProblem(policy, { id: "google-vertex", settings: { location: "eu" } }),
      providerProblem(policy, { id: "google-vertex", settings: {} }),
    ]).toEqual([
      undefined,
      "its endpoint ollama.example.com is not an approved address",
      undefined,
      "not in the EU residency policy",
      undefined,
      "region us-east-1 is not an approved EU region",
      undefined,
      "location global is not an approved EU location",
    ])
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
