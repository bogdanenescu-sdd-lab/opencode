import { describe, expect, test } from "bun:test"
import { defaultVertexLocations, vertexLocation } from "./vertex.js"

describe("vertexLocation", () => {
  test("is the location setting OpenCode fills in, or global without one", () => {
    expect([vertexLocation({ location: "europe-west4" }), vertexLocation({})]).toEqual(["europe-west4", "global"])
  })

  test("is the location of a custom endpoint, which requests really go to", () => {
    expect(
      [
        "https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1",
        "https://aiplatform.eu.rep.googleapis.com/v1",
        "https://aiplatform.googleapis.com/v1",
        "https://vertex-proxy.example.com/v1",
      ].map((baseURL) => vertexLocation({ location: "europe-west1", baseURL })),
    ).toEqual(["us-central1", "eu", "global", "europe-west1"])
  })

  test("covers the eu multi-region and EU member states' locations, not London or Zurich", () => {
    expect(defaultVertexLocations).toContain("eu")
    expect(defaultVertexLocations).not.toContain("europe-west2")
    expect(defaultVertexLocations).not.toContain("europe-west6")
  })
})
