import { Effect, Schema } from "effect"
import { DeploymentPage, ResourceGraphAnswer, resourceQuery, type AzureInventory } from "./domain.js"
import type { AzurePorts } from "./ports.js"

export const management = "https://management.azure.com"

/**
 * Asks Azure Resource Manager where a resource is and how each of its models is deployed: Resource Graph finds it in
 * any subscription the signed-in identity can read, then its deployments list each one's type (its SKU).
 */
export const lookupResource = Effect.fn("EuResidency.lookupAzure")(function* (resource: string, ports: AzurePorts) {
  const token = yield* ports.token()
  const found = yield* ports
    .request({
      method: "POST",
      url: `${management}/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01`,
      token,
      body: { query: resourceQuery(resource) },
    })
    .pipe(Effect.flatMap(decode(ResourceGraphAnswer)))
  const account = found.data[0]
  if (!account) return yield* Effect.fail(new Error(`no Azure resource named ${resource} is visible to this sign-in`))
  const deployments: AzureInventory["deployments"][number][] = []
  for (let url: string | undefined = `${management}${account.id}/deployments?api-version=2024-10-01`; url; ) {
    const page: typeof DeploymentPage.Type = yield* ports
      .request({ method: "GET", url, token })
      .pipe(Effect.flatMap(decode(DeploymentPage)))
    deployments.push(...page.value.map((item) => ({ name: item.name, type: item.sku?.name ?? "unknown" })))
    // Each page carries the management token, so a page link must stay on the management endpoint.
    if (page.nextLink !== undefined && new URL(page.nextLink).origin !== management)
      return yield* Effect.fail(new Error("Azure returned a deployment page outside the management endpoint"))
    url = page.nextLink
  }
  return { location: account.location.toLowerCase(), deployments } satisfies AzureInventory
})

function decode<S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) {
  return (value: unknown) =>
    Schema.decodeUnknownEffect(schema)(value).pipe(
      Effect.mapError((cause) => new Error(`unexpected answer from Azure: ${cause.message}`)),
    )
}
