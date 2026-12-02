import { describe, expect, test } from "bun:test"
import { azureResourceName, resourceQuery } from "./domain.js"

describe("azureResourceName", () => {
  test("is the custom subdomain of an Azure OpenAI or Foundry endpoint", () => {
    expect(
      [
        "https://contoso-eu.openai.azure.com/openai",
        "https://Contoso-EU.services.ai.azure.com/anthropic/v1",
        "https://contoso-eu.cognitiveservices.azure.com/",
      ].map((baseURL) => azureResourceName({ baseURL })),
    ).toEqual(["contoso-eu", "contoso-eu", "contoso-eu"])
  })

  test("is the resourceName setting without such an endpoint", () => {
    expect(azureResourceName({ resourceName: "contoso-eu", baseURL: "https://gateway.example.com/v1" })).toBe(
      "contoso-eu",
    )
  })

  test("is nothing when no name is set, or the name is not one Azure allows", () => {
    expect(azureResourceName({})).toBeUndefined()
    expect(azureResourceName({ resourceName: "x' or 1==1 //" })).toBeUndefined()
  })
})

describe("resourceQuery", () => {
  test("finds the account by its custom subdomain and returns its ID and region", () => {
    expect(resourceQuery("contoso-eu")).toBe(
      "resources | where type =~ 'microsoft.cognitiveservices/accounts' | where tostring(properties.customSubDomainName) =~ 'contoso-eu' | project id, location | take 1",
    )
  })
})
