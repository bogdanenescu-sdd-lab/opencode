import { describe, expect, test } from "bun:test"
import { readSettings } from "./settings.js"

describe("readSettings", () => {
  test("describes the provider from the environment alone", () => {
    expect(
      readSettings(undefined, {
        OPENCODE_DISCOVER_URL: "http://192.168.1.20:8888/v1/",
        OPENCODE_DISCOVER_API_KEY: "sk-test",
      }),
    ).toEqual({
      ok: true,
      settings: {
        endpoints: [
          {
            providerID: "local",
            name: "Local models",
            baseURL: "http://192.168.1.20:8888/v1",
            apiKey: "sk-test",
            includeUnloaded: false,
          },
        ],
        refreshSeconds: 30,
        compactionBuffer: 0.3,
      },
    })
  })

  test("reads providers from the options, with the key from the variable they name", () => {
    const result = readSettings(
      {
        providers: {
          unsloth: { name: "Unsloth Studio", baseURL: "http://gpu:8888/v1", apiKeyEnv: "UNSLOTH_API_KEY" },
          vllm2: { baseURL: "https://vllm.internal/v1", includeUnloaded: true },
        },
        refreshSeconds: 60,
        compactionBuffer: "40%",
      },
      { UNSLOTH_API_KEY: "sk-from-variable" },
    )
    expect(result).toEqual({
      ok: true,
      settings: {
        endpoints: [
          {
            providerID: "unsloth",
            name: "Unsloth Studio",
            baseURL: "http://gpu:8888/v1",
            apiKey: "sk-from-variable",
            includeUnloaded: false,
          },
          { providerID: "vllm2", name: "vllm2", baseURL: "https://vllm.internal/v1", includeUnloaded: true },
        ],
        refreshSeconds: 60,
        compactionBuffer: 0.4,
      },
    })
  })

  test("is idle with nothing set", () => {
    expect(readSettings(undefined, {})).toEqual({
      ok: true,
      settings: { endpoints: [], refreshSeconds: 30, compactionBuffer: 0.3 },
    })
  })

  test("reads the compaction buffer from the environment when the options leave it out", () => {
    const settings = (env: Record<string, string>) => {
      const result = readSettings(undefined, env)
      return result.ok ? result.settings.compactionBuffer : result.errors
    }
    expect(settings({ OPENCODE_DISCOVER_COMPACTION_BUFFER: "0%" })).toBe(0)
    expect(settings({ OPENCODE_DISCOVER_COMPACTION_BUFFER: " 45% " })).toBe(0.45)
    expect(settings({ OPENCODE_DISCOVER_COMPACTION_BUFFER: "95%" })).toEqual([
      'compactionBuffer must be a percentage from "0%" to "90%", got "95%"',
    ])
    expect(readSettings({ compactionBuffer: "20000" }, {}).ok).toBe(false)
  })

  test("refuses unknown options, a bad URL, a bad provider ID and a provider set twice", () => {
    expect(readSettings({ apiKey: "sk" }, {}).ok).toBe(false)
    const result = readSettings(
      { providers: { local: { baseURL: "gpu:8888" }, "Bad ID": { baseURL: "http://gpu/v1" } } },
      { OPENCODE_DISCOVER_URL: "http://gpu/v1" },
    )
    expect(result).toEqual({
      ok: false,
      errors: [
        'baseURL for "local" must be an http:// or https:// URL, got "gpu:8888"',
        'provider ID "Bad ID" may use only a-z, 0-9, ".", "_" and "-"',
        'provider "local" is set both in the options and by OPENCODE_DISCOVER_URL',
      ],
    })
  })
})
