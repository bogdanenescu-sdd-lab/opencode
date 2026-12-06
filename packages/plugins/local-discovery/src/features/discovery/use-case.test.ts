import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import type { Endpoint } from "../../shared/settings.js"
import type { DiscoveryPorts } from "./ports.js"
import { discover } from "./use-case.js"

const endpoint: Endpoint = {
  providerID: "local",
  name: "Local models",
  baseURL: "http://gpu:8888/v1",
  apiKey: "sk-test",
  includeUnloaded: false,
}

const models = { data: [{ id: "model-a", context_length: 40960, loaded: true }] }
const props = { default_generation_settings: { n_ctx: 216832 }, modalities: { vision: true } }

/** Answers from a fixed table and records each request; a URL missing from the table fails as the server would. */
function serverPorts(answers: Record<string, unknown>) {
  const requests: { url: string; apiKey: string | undefined }[] = []
  const ports: DiscoveryPorts = {
    getJson: (url, apiKey) => {
      requests.push({ url, apiKey })
      return url in answers ? Effect.succeed(answers[url]) : Effect.fail(new Error(`${url} answered HTTP 404`))
    },
  }
  return { ports, requests }
}

describe("discover", () => {
  test("reads the model list, then /props beside /v1, with the key", async () => {
    const server = serverPorts({ "http://gpu:8888/v1/models": models, "http://gpu:8888/props": props })
    expect(await Effect.runPromise(discover(endpoint, server.ports))).toEqual([
      { id: "model-a", name: "model-a", context: 216832, vision: true },
    ])
    expect(server.requests).toEqual([
      { url: "http://gpu:8888/v1/models", apiKey: "sk-test" },
      { url: "http://gpu:8888/props", apiKey: "sk-test" },
    ])
  })

  test("still lists the models when the server has no /props", async () => {
    const server = serverPorts({ "http://gpu:8888/v1/models": models })
    expect(await Effect.runPromise(discover(endpoint, server.ports))).toEqual([
      { id: "model-a", name: "model-a", context: 40960 },
    ])
  })

  test("fails when the model list cannot be read", async () => {
    const error = await Effect.runPromise(Effect.flip(discover(endpoint, serverPorts({}).ports)))
    expect(error.message).toBe("http://gpu:8888/v1/models answered HTTP 404")
  })
})
