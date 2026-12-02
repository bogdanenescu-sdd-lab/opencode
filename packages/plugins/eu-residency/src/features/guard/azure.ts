import type { AzureInventory, AzureLookup } from "../azure/domain.js"
import type { Hidden, ProviderInput } from "./domain.js"

/**
 * Azure regions in EU member states. A Data Zone deployment in one of them is processed within Microsoft's EU Data
 * Boundary. UK, Swiss and Norwegian regions are outside the EU, so a policy adds them itself when it accepts them.
 */
export const defaultAzureLocations = [
  "northeurope",
  "westeurope",
  "swedencentral",
  "swedensouth",
  "germanywestcentral",
  "germanynorth",
  "francecentral",
  "francesouth",
  "italynorth",
  "polandcentral",
  "spaincentral",
]

/**
 * Deployment types that keep processing in the resource's geography or data zone. Global types may process in any
 * Azure region, and Developer deployments have no residency commitment.
 */
export const defaultAzureDeploymentTypes = [
  "Standard",
  "ProvisionedManaged",
  "DataZoneStandard",
  "DataZoneProvisionedManaged",
  "DataZoneBatch",
]

interface AzureRule {
  readonly locations?: readonly string[]
  readonly deploymentTypes?: readonly string[]
}

/** Why the whole Azure provider is hidden: its resource is unknown, unchecked, or outside the approved regions. */
export function azureProviderProblem(rule: AzureRule, resource: string | undefined, lookup: AzureLookup | undefined) {
  if (resource === undefined) return "its Azure resource name is not set, so its deployments cannot be checked"
  if (lookup === undefined || lookup.status === "pending") return "its Azure deployments are not checked yet"
  if (lookup.status === "failed") return `its Azure deployments could not be checked: ${lookup.error}`
  const location = lookup.inventory.location
  if ((rule.locations ?? defaultAzureLocations).includes(location)) return undefined
  return `Azure resource ${resource} is in ${location}, not an approved EU region`
}

/** The models of an Azure resource in an approved region whose deployment type, or missing deployment, hides them. */
export function azureModelProblems(rule: AzureRule, provider: ProviderInput, inventory: AzureInventory): Hidden[] {
  const types = rule.deploymentTypes ?? defaultAzureDeploymentTypes
  return provider.models.flatMap((model) => {
    // Azure compares deployment names without case.
    const deployment = inventory.deployments.find((item) => item.name.toLowerCase() === model.modelID.toLowerCase())
    if (!deployment)
      return [{ providerID: provider.id, modelID: model.id, reason: `no deployment named ${model.modelID}` }]
    if (types.includes(deployment.type)) return []
    return [
      {
        providerID: provider.id,
        modelID: model.id,
        reason: `its ${deployment.type} deployment may process outside the EU`,
      },
    ]
  })
}
