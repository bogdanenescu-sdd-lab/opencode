/**
 * The `eu` multi-region and the locations in EU member states. europe-west2 (London) and europe-west6 (Zurich) are
 * outside the EU, so a policy adds them itself when the organisation accepts them.
 */
export const defaultVertexLocations = [
  "eu",
  "europe-west1",
  "europe-west3",
  "europe-west4",
  "europe-west8",
  "europe-west9",
  "europe-west10",
  "europe-west12",
  "europe-north1",
  "europe-north2",
  "europe-central2",
  "europe-southwest1",
]

/**
 * The location a Vertex AI provider sends requests to: the one in a custom endpoint, or else its `location` setting,
 * which OpenCode fills in from GOOGLE_VERTEX_LOCATION and similar variables, or `global` without one.
 */
export function vertexLocation(settings: Readonly<Record<string, unknown>>) {
  const fromURL = typeof settings.baseURL === "string" ? endpointLocation(settings.baseURL) : undefined
  if (fromURL) return fromURL
  return typeof settings.location === "string" ? settings.location : "global"
}

function endpointLocation(url: string) {
  if (!URL.canParse(url)) return undefined
  const host = new URL(url).hostname
  if (host === "aiplatform.googleapis.com") return "global"
  // aiplatform.<eu|us>.rep.googleapis.com for a multi-region, <location>-aiplatform.googleapis.com for one location.
  return (
    /^aiplatform\.([a-z0-9-]+)\.rep\.googleapis\.com$/.exec(host)?.[1] ??
    /^([a-z0-9-]+)-aiplatform\.googleapis\.com$/.exec(host)?.[1]
  )
}
