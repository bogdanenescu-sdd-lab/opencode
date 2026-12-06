import { describe, expect, test } from "bun:test"
import { readInventory } from "./domain.js"

// Trimmed from a real Unsloth Studio answer: one loaded GGUF and one model it lists but has not loaded.
const unslothModels = {
  object: "list",
  data: [
    {
      id: "example/model-27b-gguf",
      object: "model",
      owned_by: "unsloth-studio",
      quant: "Q8_0",
      context_length: 216832,
      max_context_length: 262144,
      loaded: true,
      status: { value: "loaded" },
    },
    {
      id: "example/model-27b-small-gguf",
      owned_by: "unsloth-studio",
      loaded: false,
      quant: "UD-Q4_K_XL",
      display_name: "Model-27B-small-GGUF",
      status: { value: "unloaded" },
    },
  ],
}

const unslothProps = {
  default_generation_settings: { n_ctx: 216832 },
  model_alias: "example/model-27b-gguf",
  modalities: { vision: true, audio: false },
}

describe("readInventory", () => {
  test("offers the loaded Unsloth model with its loaded context and vision", () => {
    expect(readInventory({ models: unslothModels, props: unslothProps, includeUnloaded: false })).toEqual([
      {
        id: "example/model-27b-gguf",
        name: "example/model-27b-gguf (Q8_0)",
        context: 216832,
        vision: true,
      },
    ])
  })

  test("lists unloaded models only when asked, without a context it does not know", () => {
    const models = readInventory({ models: unslothModels, includeUnloaded: true })
    expect(models.map((model) => [model.id, model.name, model.context])).toEqual([
      [
        "example/model-27b-gguf",
        "example/model-27b-gguf (Q8_0)",
        216832,
      ],
      ["example/model-27b-small-gguf", "Model-27B-small-GGUF (UD-Q4_K_XL)", undefined],
    ])
  })

  test("prefers the slot context from /props over the model's maximum", () => {
    const models = { data: [{ id: "m", max_context_length: 262144 }] }
    expect(
      readInventory({ models, props: { default_generation_settings: { n_ctx: 8192 } }, includeUnloaded: false })[0]
        ?.context,
    ).toBe(8192)
  })

  test("reads vLLM's max_model_len", () => {
    const models = { object: "list", data: [{ id: "example/model-8b", owned_by: "vllm", max_model_len: 40960 }] }
    expect(readInventory({ models, includeUnloaded: false })).toEqual([
      { id: "example/model-8b", name: "example/model-8b", context: 40960 },
    ])
  })

  test("falls back to llama.cpp's training context when no runtime figure is given", () => {
    const models = { data: [{ id: "model.gguf", meta: { n_ctx_train: 131072, n_vocab: 151936 } }] }
    expect(readInventory({ models, includeUnloaded: false })[0]?.context).toBe(131072)
  })

  test("applies /props only to the model it names", () => {
    const models = {
      data: [
        { id: "a", context_length: 4096 },
        { id: "b", context_length: 8192 },
      ],
    }
    const props = { model_alias: "b", default_generation_settings: { n_ctx: 16384 }, modalities: { vision: true } }
    expect(readInventory({ models, props, includeUnloaded: false })).toEqual([
      { id: "a", name: "a", context: 4096 },
      { id: "b", name: "b", context: 16384, vision: true },
    ])
  })

  test("leaves the context out when the server reports none, such as Ollama", () => {
    const models = { object: "list", data: [{ id: "model:8b", object: "model", owned_by: "library" }] }
    expect(readInventory({ models, includeUnloaded: false })).toEqual([{ id: "model:8b", name: "model:8b" }])
  })

  test("skips entries of an unknown shape and keeps the rest", () => {
    const models = { data: [{ id: 7 }, null, { id: "" }, { id: "ok", context_length: -1 }] }
    expect(readInventory({ models, includeUnloaded: false })).toEqual([{ id: "ok", name: "ok" }])
  })

  test("returns nothing for an answer that is not a model list", () => {
    expect(readInventory({ models: { detail: "API endpoint not found" }, includeUnloaded: false })).toEqual([])
  })
})
