import { describe, expect, test } from "bun:test"
import type { ProviderEditor } from "@opencode/plugin/effect/provider"
import type { Types } from "effect"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import type { Endpoint } from "../../shared/settings.js"
import { applyInventory, inputLimit, providerPackage } from "./apply.js"

const endpoint: Endpoint = {
  providerID: "local",
  name: "Unsloth Studio",
  baseURL: "http://gpu:8888/v1",
  apiKey: "sk-test",
  includeUnloaded: false,
}

/**
 * Core's provider editor in memory: the plugin cannot depend on core. Like core's, an updated model starts from an
 * existing copy or from `Model.Info.default`, and an updated provider from `Provider.Info.empty`.
 */
function memoryEditor(): ProviderEditor {
  const records = new Map<string, { provider: Provider.Info; models: Map<string, Model.Info> }>()
  const entry = (id: string) => {
    const existing = records.get(id)
    if (existing) return existing
    const created = { provider: Provider.Info.empty(Provider.ID.make(id)), models: new Map<string, Model.Info>() }
    records.set(id, created)
    return created
  }
  return {
    list: () => [...records.values()],
    get: (id) => records.get(id),
    add: (definition) => {
      records.set(definition.info.id, {
        provider: definition.info,
        models: new Map(definition.models.map((model) => [model.id, model])),
      })
    },
    update: (id, update) => {
      const record = entry(id)
      const provider = structuredClone(record.provider)
      update(provider)
      record.provider = provider
    },
    remove: (id) => void records.delete(id),
    models: {
      set: (id, models) => {
        entry(id).models = new Map(models.map((model) => [model.id, model]))
      },
      update: (providerID, modelID, update) => {
        const record = entry(providerID)
        // An owned copy, as core's editor makes, is writable.
        const model = structuredClone(
          record.models.get(modelID) ?? Model.Info.default(Provider.ID.make(providerID), Model.ID.make(modelID)),
        ) as Types.DeepMutable<Model.Info>
        update(model)
        record.models.set(modelID, model)
      },
      remove: (providerID, modelID) => void records.get(providerID)?.models.delete(modelID),
    },
  }
}

describe("applyInventory", () => {
  test("lists the server as an OpenAI-compatible provider with its models' real windows", () => {
    const providers = memoryEditor()
    applyInventory(
      providers,
      endpoint,
      [
        { id: "model-a", name: "Model A (Q8_0)", context: 216_832, vision: true },
        { id: "small", name: "small", context: 16_384 },
      ],
      0.3,
    )
    const record = providers.get("local")
    expect(record?.provider).toMatchObject({
      name: "Unsloth Studio",
      activation: "enabled",
      package: providerPackage,
      settings: { baseURL: "http://gpu:8888/v1", provider: "local", apiKey: "sk-test" },
    })
    expect(record?.models.get("model-a")).toMatchObject({
      modelID: "model-a",
      name: "Model A (Q8_0)",
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      limit: { context: 216_832, input: 178_568, output: 216_832 },
    })
    expect(record?.models.get("small")?.capabilities.input).toEqual(["text"])
    expect(record?.models.get("small")?.limit).toEqual({ context: 16_384, input: 13_492, output: 16_384 })
  })

  test("sets no input limit when the buffer is off, and keeps the default limit for an unknown window", () => {
    const providers = memoryEditor()
    applyInventory(
      providers,
      endpoint,
      [
        { id: "model-a", name: "model-a", context: 216_832 },
        { id: "mystery", name: "mystery" },
      ],
      0,
    )
    expect(providers.get("local")?.models.get("model-a")?.limit).toEqual({ context: 216_832, output: 216_832 })
    expect(providers.get("local")?.models.get("mystery")?.limit).toEqual(
      Model.Info.default(Provider.ID.make("local"), Model.ID.make("mystery")).limit,
    )
  })

  test("drops models the server stopped running", () => {
    const providers = memoryEditor()
    applyInventory(providers, endpoint, [{ id: "old", name: "old", context: 32_768 }], 0.3)
    applyInventory(providers, endpoint, [{ id: "new", name: "new", context: 32_768 }], 0.3)
    expect([...(providers.get("local")?.models.keys() ?? [])]).toEqual(["new"])
  })

  test("adds no provider for a server with nothing loaded", () => {
    const providers = memoryEditor()
    applyInventory(providers, endpoint, [], 0.3)
    expect(providers.list()).toEqual([])
  })
})

describe("inputLimit", () => {
  test("starts compaction with the buffer left free under the default reserve", () => {
    // Compaction starts at input − max(15% of input, 16k): 178,568 − 26,785 = 151,783, 70% of the window.
    expect(inputLimit(216_832, 0.3)).toBe(178_568)
  })

  test("uses the share alone for a window too small for the minimum reserve", () => {
    // Below 32k the reserve is 15% only: 13,492 − 2,023 = 11,469, 70% of the window.
    expect(inputLimit(16_384, 0.3)).toBe(13_492)
  })

  test("leaves the input unset when the default reserve already keeps the buffer free", () => {
    expect([inputLimit(216_832, 0), inputLimit(216_832, 0.15), inputLimit(40_960, 0.3)]).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })
})
