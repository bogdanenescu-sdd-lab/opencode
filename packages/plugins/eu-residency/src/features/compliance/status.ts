import { hostOf, type ComplianceStatus } from "../../shared/compliance.js"
import type { PolicyResult, ProviderRule } from "../../shared/policy.js"
import { azureResourceName, type AzureLookup } from "../azure/domain.js"
import { retentionDays, type EgressRow } from "../egress/domain.js"
import { bedrockRegion } from "../guard/bedrock.js"
import type { Hidden, ProviderInput } from "../guard/domain.js"
import { vertexLocation } from "../guard/vertex.js"

export interface ResidencyState {
  readonly result: PolicyResult
  readonly sha256?: string
  /** The providers with models, as the guard last saw them, and what it hid. */
  readonly providers: readonly ProviderInput[]
  readonly hidden: readonly Hidden[]
  readonly azure: (resource: string) => AzureLookup | undefined
  /** The egress record's rows over the days reported. */
  readonly egress: readonly EgressRow[]
  readonly egressDays: number
}

/**
 * What `/compliance` reports about EU residency. Each offered provider is a recipient, named by its provider ID, with
 * the location the plugin checked; a provider the organisation vouches for (`trusted`) has none the plugin checked.
 */
export function residencyStatus(state: ResidencyState): ComplianceStatus {
  const result = state.result
  if (result.status === "off")
    return { version: 1, control: "EU residency", state: "off", facts: [], recipients: [], retention: [], measures: [] }
  const settings = { path: result.path, ...(state.sha256 === undefined ? {} : { sha256: state.sha256 }) }
  if (result.status === "invalid")
    return {
      version: 1,
      control: "EU residency",
      state: "invalid",
      settings,
      problem: `The policy could not be read, so every model is hidden: ${result.error}`,
      facts: [],
      recipients: [],
      retention: [],
      measures: ["Every model hidden while the policy can't be read"],
    }
  const policy = result.policy
  const offered = state.providers.filter(
    (provider) => !state.hidden.some((item) => item.providerID === provider.id && item.modelID === undefined),
  )
  const flagged = state.egress.filter((row) => row.flagged !== undefined)
  return {
    version: 1,
    control: "EU residency",
    state: "on",
    settings,
    ...(flagged.length === 0
      ? {}
      : {
          problem: `${flagged.reduce((sum, row) => sum + row.count, 0)} requests in the last ${state.egressDays} days went to models the policy hides: ${flagged.map((row) => `${row.providerID}/${row.modelID}`).join(", ")}`,
        }),
    facts: [
      { label: "Approved providers", value: Object.keys(policy.providers).join(", ") || "none" },
      {
        label: "Hidden by the policy",
        value:
          state.hidden.length === 0
            ? "nothing"
            : state.hidden
                .map(
                  (item) =>
                    `${item.providerID}${item.modelID === undefined ? "" : `/${item.modelID}`} (${item.reason})`,
                )
                .join("; "),
      },
      ...egressFacts(state.egress, state.egressDays),
    ],
    recipients: offered.flatMap((provider) => {
      const rule = policy.providers[provider.id]
      if (rule === undefined) return []
      return [
        {
          name: provider.id,
          data: "prompts, and the files and tool output the agent sends to the model",
          location: locate(rule, provider.settings, state.azure),
          ...(rule.evidence === undefined ? {} : { evidence: rule.evidence }),
        },
      ]
    }),
    retention: [
      { what: "Egress record: model requests per day, by provider, model and host", period: `${retentionDays} days` },
    ],
    measures: [
      "Providers and models outside the EU residency policy hidden, including providers it doesn't name",
      "Where each model request went recorded per day, and requests to hidden models flagged",
    ],
  }
}

/** Where a provider processes, as far as the plugin checked it. */
function locate(rule: ProviderRule, settings: Readonly<Record<string, unknown>>, azure: ResidencyState["azure"]) {
  if (rule.rule === "trusted") return "not checked by the plugin; see the evidence"
  if (rule.rule === "host")
    return typeof settings.baseURL === "string" ? `host ${hostOf(settings.baseURL)}` : "no endpoint set"
  if (rule.rule === "amazon-bedrock") return `AWS region ${bedrockRegion(settings)}`
  if (rule.rule === "google-vertex") return `Google Cloud location ${vertexLocation(settings)}`
  const resource = azureResourceName(settings)
  const lookup = resource === undefined ? undefined : azure(resource)
  if (lookup?.status === "found") return `Azure region ${lookup.inventory.location} (resource ${resource})`
  if (lookup?.status === "failed") return `Azure resource ${resource}: its region could not be read`
  return `Azure resource ${resource ?? "unknown"}: its region is still being read`
}

function egressFacts(rows: readonly EgressRow[], days: number) {
  if (rows.length === 0) return [{ label: `Model requests, last ${days} days`, value: "none recorded" }]
  const hosts = new Map<string, { count: number; models: Set<string> }>()
  for (const row of rows) {
    const entry = hosts.get(row.host) ?? { count: 0, models: new Set<string>() }
    entry.count += row.count
    entry.models.add(`${row.providerID}/${row.modelID}`)
    hosts.set(row.host, entry)
  }
  return [...hosts].map(([host, entry]) => ({
    label: `Model requests to ${host}, last ${days} days`,
    value: `${entry.count} (${[...entry.models].join(", ")})`,
  }))
}
