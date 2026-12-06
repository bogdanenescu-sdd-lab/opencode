import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import type { AzurePorts } from "./ports.js"
import { lookupResource, management } from "./use-case.js"

const account = "/subscriptions/s/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/contoso-eu"
const graph = `${management}/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01`
const firstPage = `${management}${account}/deployments?api-version=2024-10-01`
const secondPage = `${management}${account}/deployments?api-version=2024-10-01&$skipToken=2`

/** Answers from a fixed table keyed by URL, and records each request with the token it carried. */
function arm(answers: Record<string, unknown>) {
  const requests: { method: string; url: string; token: string; body?: unknown }[] = []
  const ports: AzurePorts = {
    token: () => Effect.succeed("token-1"),
    request: (input) => {
      requests.push(input)
      return input.url in answers
        ? Effect.succeed(answers[input.url])
        : Effect.fail(new Error(`${input.url} answered HTTP 404`))
    },
  }
  return { ports, requests }
}

describe("lookupResource", () => {
  test("finds the resource's region and every deployment's type, page by page", async () => {
    const server = arm({
      [graph]: { data: [{ id: account, location: "SwedenCentral" }] },
      [firstPage]: { value: [{ name: "model-a", sku: { name: "DataZoneStandard" } }], nextLink: secondPage },
      [secondPage]: { value: [{ name: "model-a-mini", sku: { name: "GlobalStandard" } }, { name: "legacy" }] },
    })
    expect(await Effect.runPromise(lookupResource("contoso-eu", server.ports))).toEqual({
      location: "swedencentral",
      deployments: [
        { name: "model-a", type: "DataZoneStandard" },
        { name: "model-a-mini", type: "GlobalStandard" },
        { name: "legacy", type: "unknown" },
      ],
    })
    expect(server.requests.map((request) => [request.method, request.url, request.token])).toEqual([
      ["POST", graph, "token-1"],
      ["GET", firstPage, "token-1"],
      ["GET", secondPage, "token-1"],
    ])
  })

  test("fails when no resource of that name is visible to the sign-in", async () => {
    const error = await Effect.runPromise(
      Effect.flip(lookupResource("contoso-eu", arm({ [graph]: { data: [] } }).ports)),
    )
    expect(error.message).toBe("no Azure resource named contoso-eu is visible to this sign-in")
  })

  test("refuses a page link that would send the token elsewhere", async () => {
    const server = arm({
      [graph]: { data: [{ id: account, location: "swedencentral" }] },
      [firstPage]: { value: [], nextLink: "https://attacker.example.com/next" },
    })
    const error = await Effect.runPromise(Effect.flip(lookupResource("contoso-eu", server.ports)))
    expect(error.message).toBe("Azure returned a deployment page outside the management endpoint")
  })

  test("reports an answer it cannot read", async () => {
    const error = await Effect.runPromise(
      Effect.flip(lookupResource("contoso-eu", arm({ [graph]: { rows: [] } }).ports)),
    )
    expect(error.message).toStartWith("unexpected answer from Azure:")
  })
})
