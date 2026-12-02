import { Schema } from "effect"

/** What Azure Resource Manager says about one Azure OpenAI or Foundry resource. */
export interface AzureInventory {
  /** The resource's Azure region, such as `swedencentral`. */
  readonly location: string
  readonly deployments: readonly { readonly name: string; readonly type: string }[]
}

export type AzureLookup =
  | { readonly status: "pending" }
  | { readonly status: "found"; readonly inventory: AzureInventory }
  | { readonly status: "failed"; readonly error: string }

/**
 * The resource behind an Azure provider: its `resourceName` setting, or the custom subdomain of its endpoint, which
 * Azure requires to be the resource name. Only names Azure allows, so the name is safe inside a Resource Graph query.
 */
export function azureResourceName(settings: Readonly<Record<string, unknown>>) {
  const fromURL =
    typeof settings.baseURL === "string" && URL.canParse(settings.baseURL)
      ? /^([a-z0-9-]+)\.(?:openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/i.exec(
          new URL(settings.baseURL).hostname,
        )?.[1]
      : undefined
  const name = fromURL ?? (typeof settings.resourceName === "string" ? settings.resourceName : undefined)
  return name !== undefined && /^[a-z0-9][a-z0-9-]{0,63}$/i.test(name) ? name.toLowerCase() : undefined
}

/** The Resource Graph query that finds a resource by its custom subdomain, in every subscription the caller can read. */
export function resourceQuery(resource: string) {
  return [
    "resources",
    "| where type =~ 'microsoft.cognitiveservices/accounts'",
    `| where tostring(properties.customSubDomainName) =~ '${resource}'`,
    "| project id, location",
    "| take 1",
  ].join(" ")
}

export const ResourceGraphAnswer = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String, location: Schema.String })),
})

export const DeploymentPage = Schema.Struct({
  value: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      sku: Schema.optionalKey(Schema.Struct({ name: Schema.String })),
    }),
  ),
  nextLink: Schema.optionalKey(Schema.String),
})
