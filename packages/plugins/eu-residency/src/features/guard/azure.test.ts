import { describe, expect, test } from "bun:test"
import type { AzureInventory, AzureLookup } from "../azure/domain.js"
import { azureModelProblems, azureProviderProblem } from "./azure.js"

const provider = {
  id: "azure",
  settings: {},
  models: [
    { id: "model-a", modelID: "MODEL-A" },
    { id: "model-a-mini", modelID: "model-a-mini" },
    { id: "o3", modelID: "o3" },
  ],
}
const inventory = (location: string): AzureInventory => ({
  location,
  deployments: [
    { name: "model-a", type: "DataZoneStandard" },
    { name: "model-a-mini", type: "GlobalStandard" },
  ],
})
const found = (location: string): AzureLookup => ({ status: "found", inventory: inventory(location) })

describe("azureProviderProblem", () => {
  test("allows a resource in an EU member state's region", () => {
    expect(azureProviderProblem({}, "contoso-eu", found("swedencentral"))).toBeUndefined()
  })

  test("hides a resource outside the approved regions", () => {
    expect(azureProviderProblem({}, "contoso-us", found("eastus"))).toBe(
      "Azure resource contoso-us is in eastus, not an approved EU region",
    )
    // UK South is in Europe but not in the EU, so a policy accepts it only on purpose.
    expect(azureProviderProblem({}, "contoso-uk", found("uksouth"))).toBeDefined()
    expect(azureProviderProblem({ locations: ["uksouth"] }, "contoso-uk", found("uksouth"))).toBeUndefined()
  })

  test("hides the provider until its deployments are checked, and when they cannot be", () => {
    expect([
      azureProviderProblem({}, undefined, undefined),
      azureProviderProblem({}, "c", undefined),
      azureProviderProblem({}, "c", { status: "pending" }),
      azureProviderProblem({}, "c", { status: "failed", error: "az is not signed in" }),
    ]).toEqual([
      "its Azure resource name is not set, so its deployments cannot be checked",
      "its Azure deployments are not checked yet",
      "its Azure deployments are not checked yet",
      "its Azure deployments could not be checked: az is not signed in",
    ])
  })
})

describe("azureModelProblems", () => {
  test("keeps Data Zone and regional deployments, and hides Global ones and models without a deployment", () => {
    expect(azureModelProblems({}, provider, inventory("swedencentral"))).toEqual([
      {
        providerID: "azure",
        modelID: "model-a-mini",
        reason: "its GlobalStandard deployment may process outside the EU",
      },
      { providerID: "azure", modelID: "o3", reason: "no deployment named o3" },
    ])
  })

  test("uses the policy's own deployment types when it lists them", () => {
    expect(
      azureModelProblems({ deploymentTypes: ["DataZoneStandard", "GlobalStandard"] }, provider, inventory("x")),
    ).toEqual([{ providerID: "azure", modelID: "o3", reason: "no deployment named o3" }])
  })
})
