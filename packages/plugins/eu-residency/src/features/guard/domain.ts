import type { Policy, ProviderRule } from "../../shared/policy.js"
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

/**
 * Which providers and models the policy hides. A provider it does not name is hidden: the policy lists what an
 * organisation approved, so anything new, such as one a plugin adds later, stays out until someone approves it.
 */
export function evaluate(policy: Policy, providers: readonly ProviderInput[]) {
  const hidden: Hidden[] = providers.flatMap((provider) => {
    const rule = policy.providers[provider.id]
    if (rule === undefined) return [{ providerID: provider.id, reason: "not in the EU residency policy" }]
    return checkRule(rule, provider)
  })
  return { hidden }
}

/** One line per hidden provider or model, for the log. */
export function describe(hidden: readonly Hidden[]) {
  return hidden
    .map((item) => `${item.modelID ? `${item.providerID}/${item.modelID}` : item.providerID}: ${item.reason}`)
    .join("; ")
}

function checkRule(rule: ProviderRule, provider: ProviderInput): Hidden[] {
  if (rule.rule === "trusted") return []
  if (rule.rule === "google-vertex") {
    const location = vertexLocation(provider.settings)
    if ((rule.locations ?? defaultVertexLocations).includes(location)) return []
    return [{ providerID: provider.id, reason: `location ${location} is not an approved EU location` }]
  }
  const regions = rule.regions ?? defaultBedrockRegions
  const region = bedrockRegion(provider.settings)
  if (!regions.includes(region))
    return [{ providerID: provider.id, reason: `region ${region} is not an approved EU region` }]
  return provider.models.flatMap((model) => {
    const problem = bedrockModelProblem(model.modelID, regions)
    return problem ? [{ providerID: provider.id, modelID: model.id, reason: problem }] : []
  })
}
