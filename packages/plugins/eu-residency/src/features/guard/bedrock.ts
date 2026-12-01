/**
 * Regions of EU member states. eu-west-2 (London) and eu-central-2 (Zurich) are outside the EU, so a policy adds them
 * itself when the organisation accepts them.
 */
export const defaultBedrockRegions = [
  "eu-central-1",
  "eu-west-1",
  "eu-west-3",
  "eu-north-1",
  "eu-south-1",
  "eu-south-2",
]

/** Cross-region inference profiles route a request to any region of their geography. Only `eu.` stays in Europe. */
const geographies = new Set(["us", "us-gov", "eu", "apac", "jp", "au", "ca", "global"])

/**
 * The region a Bedrock provider sends requests to: the one in a custom endpoint, such as a VPC endpoint, or else its
 * `region` setting. OpenCode fills that in from AWS_REGION or AWS_DEFAULT_REGION, or `us-east-1` without either.
 */
export function bedrockRegion(settings: Readonly<Record<string, unknown>>) {
  const fromURL = typeof settings.baseURL === "string" ? endpointRegion(settings.baseURL) : undefined
  if (fromURL) return fromURL
  return typeof settings.region === "string" ? settings.region : "us-east-1"
}

/** Why a Bedrock model would process outside the allowed regions, or undefined when it stays within them. */
export function bedrockModelProblem(modelID: string, regions: readonly string[]) {
  // An application inference profile names its own region.
  const arn = /^arn:aws[a-z-]*:bedrock:([a-z0-9-]+):/.exec(modelID)
  if (arn) return regions.includes(arn[1]) ? undefined : `its inference profile is in ${arn[1]}`
  const prefix = modelID.split(".")[0]
  if (!geographies.has(prefix) || prefix === "eu") return undefined
  return `the ${prefix}. inference profile may process outside the EU`
}

function endpointRegion(url: string) {
  if (!URL.canParse(url)) return undefined
  // bedrock-runtime.<region>.amazonaws.com, or <id>.bedrock-runtime.<region>.vpce.amazonaws.com for a VPC endpoint.
  return /(?:^|\.)bedrock-runtime(?:-fips)?\.([a-z0-9-]+)\.(?:vpce\.)?amazonaws\.com$/.exec(new URL(url).hostname)?.[1]
}
