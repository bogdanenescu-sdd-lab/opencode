import type { Policy } from "../../shared/policy.js"
import { azureResourceName, type AzureLookup } from "../azure/domain.js"
import { azureModelProblems, azureProviderProblem } from "./azure.js"
import { hostProblem } from "./host.js"
import { bedrockModelProblem, bedrockRegion, defaultBedrockRegions } from "./bedrock.js"
import { defaultVertexLocations, vertexLocation } from "./vertex.js"

/** A provider as the guard sees it: its settings, and its models with the ID each sends to the provider's API. */
export interface ProviderInput {
  readonly id: string
  readonly settings: Readonly<Record<string, unknown>>
  readonly models: readonly { readonly id: string; readonly modelID: string }[]
}

export interface Hidden {
  readonly providerID: string
  /** Absent when the whole provider is hidden. */
  readonly modelID?: string
  readonly reason: string
}

type AzureLookups = (resource: string) => AzureLookup | undefined

/**
 * Why a whole provider is hidden, or undefined when it may be offered. A provider the policy does not name is hidden:
 * the policy lists what an organisation approved, so anything new stays out until someone approves it. This needs
 * only the provider's settings, so it can decide before models exist.
 */
export function providerProblem(
  policy: Policy,
  provider: Pick<ProviderInput, "id" | "settings">,
  azure: AzureLookups = () => undefined,
) {
  const rule = policy.providers[provider.id]
  if (rule === undefined) return "not in the EU residency policy"
  if (rule.rule === "trusted") return undefined
  if (rule.rule === "host") return hostProblem(rule, provider.settings.baseURL)
  if (rule.rule === "azure") {
    const resource = azureResourceName(provider.settings)
    return azureProviderProblem(rule, resource, resource === undefined ? undefined : azure(resource))
  }
  if (rule.rule === "google-vertex") {
    const location = vertexLocation(provider.settings)
    if ((rule.locations ?? defaultVertexLocations).includes(location)) return undefined
    return `location ${location} is not an approved EU location`
  }
  const region = bedrockRegion(provider.settings)
  if ((rule.regions ?? defaultBedrockRegions).includes(region)) return undefined
  return `region ${region} is not an approved EU region`
}

/** Which providers and models the policy hides. */
export function evaluate(policy: Policy, providers: readonly ProviderInput[], azure: AzureLookups = () => undefined) {
  const hidden: Hidden[] = providers.flatMap((provider) => {
    const problem = providerProblem(policy, provider, azure)
    if (problem !== undefined) return [{ providerID: provider.id, reason: problem }]
    return modelProblems(policy, provider, azure)
  })
  return { hidden }
}

/** The Azure resources whose deployments the policy needs checked. */
export function azureResources(policy: Policy, providers: readonly Pick<ProviderInput, "id" | "settings">[]) {
  return providers.flatMap((provider) => {
    const resource = policy.providers[provider.id]?.rule === "azure" ? azureResourceName(provider.settings) : undefined
    return resource === undefined ? [] : [resource]
  })
}

/** One line per hidden provider or model, for the log. */
export function describe(hidden: readonly Hidden[]) {
  return hidden
    .map((item) => `${item.modelID ? `${item.providerID}/${item.modelID}` : item.providerID}: ${item.reason}`)
    .join("; ")
}

/** Models hidden one by one, within a provider the policy allows. */
function modelProblems(policy: Policy, provider: ProviderInput, azure: AzureLookups): Hidden[] {
  const rule = policy.providers[provider.id]
  if (rule?.rule === "azure") {
    const resource = azureResourceName(provider.settings)
    const lookup = resource === undefined ? undefined : azure(resource)
    return lookup?.status === "found" ? azureModelProblems(rule, provider, lookup.inventory) : []
  }
  if (rule?.rule !== "amazon-bedrock") return []
  const regions = rule.regions ?? defaultBedrockRegions
  return provider.models.flatMap((model) => {
    const problem = bedrockModelProblem(model.modelID, regions)
    return problem ? [{ providerID: provider.id, modelID: model.id, reason: problem }] : []
  })
}
