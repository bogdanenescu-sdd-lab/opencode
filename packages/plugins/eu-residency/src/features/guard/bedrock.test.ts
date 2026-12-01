import { describe, expect, test } from "bun:test"
import { bedrockModelProblem, bedrockRegion, defaultBedrockRegions } from "./bedrock.js"

describe("bedrockRegion", () => {
  test("is the region setting OpenCode fills in", () => {
    expect(bedrockRegion({ region: "eu-west-3" })).toBe("eu-west-3")
  })

  test("is us-east-1 without one, as OpenCode's own fallback", () => {
    expect(bedrockRegion({})).toBe("us-east-1")
  })

  test("is the region of a custom or VPC endpoint, which requests really go to", () => {
    expect(bedrockRegion({ region: "eu-central-1", baseURL: "https://bedrock-runtime.us-west-2.amazonaws.com" })).toBe(
      "us-west-2",
    )
    expect(
      bedrockRegion({
        region: "us-east-1",
        baseURL: "https://vpce-0abc-xyz.bedrock-runtime.eu-north-1.vpce.amazonaws.com",
      }),
    ).toBe("eu-north-1")
    expect(bedrockRegion({ region: "eu-west-1", baseURL: "https://bedrock.internal.example.com" })).toBe("eu-west-1")
  })
})

describe("bedrockModelProblem", () => {
  test("accepts regional models and eu. profiles", () => {
    expect(bedrockModelProblem("anthropic.claude-sonnet-4-5-v1:0", defaultBedrockRegions)).toBeUndefined()
    expect(bedrockModelProblem("eu.anthropic.claude-sonnet-4-5-v1:0", defaultBedrockRegions)).toBeUndefined()
  })

  test("rejects profiles that may route outside the EU", () => {
    expect(
      ["global", "us", "apac", "jp", "au", "ca", "us-gov"].map((prefix) =>
        bedrockModelProblem(`${prefix}.anthropic.claude`, defaultBedrockRegions),
      ),
    ).toEqual([
      "the global. inference profile may process outside the EU",
      "the us. inference profile may process outside the EU",
      "the apac. inference profile may process outside the EU",
      "the jp. inference profile may process outside the EU",
      "the au. inference profile may process outside the EU",
      "the ca. inference profile may process outside the EU",
      "the us-gov. inference profile may process outside the EU",
    ])
  })

  test("checks the region of an application inference profile", () => {
    const arn = (region: string) => `arn:aws:bedrock:${region}:123456789012:application-inference-profile/abc`
    expect(bedrockModelProblem(arn("eu-central-1"), defaultBedrockRegions)).toBeUndefined()
    expect(bedrockModelProblem(arn("us-east-1"), defaultBedrockRegions)).toBe("its inference profile is in us-east-1")
  })

  test("covers only the regions of EU member states by default", () => {
    expect(defaultBedrockRegions).not.toContain("eu-west-2")
    expect(defaultBedrockRegions).not.toContain("eu-central-2")
  })
})
