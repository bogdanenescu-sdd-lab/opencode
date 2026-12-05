import { describe, expect, test } from "bun:test"
import type { Credential } from "@opencode/schema/credential"
import type { Endpoint } from "../../shared/settings.js"
import { connectedEndpoint, endpointForm, integrationID } from "./domain.js"

const key = (value: string, baseURL?: unknown): Credential.Value => ({
  type: "key",
  key: value,
  ...(baseURL === undefined ? {} : { metadata: { baseURL } }),
})

const configured: Endpoint = {
  providerID: integrationID,
  name: "Studio on the desk",
  baseURL: "http://desk:8888/v1",
  includeUnloaded: true,
}

describe("endpointForm", () => {
  test("asks for an http(s) API endpoint before the key", () => {
    expect(endpointForm).toHaveLength(1)
    const field = endpointForm[0]
    if (field.type !== "string") throw new Error("a text field")
    expect(field.key).toBe("baseURL")
    expect(field.required).toBe(true)
    const pattern = new RegExp(field.pattern ?? "")
    expect(pattern.test("http://gpu-box:8888/v1")).toBe(true)
    expect(pattern.test("https://studio.example/v1")).toBe(true)
    expect(pattern.test("ftp://gpu-box/v1")).toBe(false)
  })
})

describe("connectedEndpoint", () => {
  test("a connection brings its own address and key", () => {
    expect(connectedEndpoint(key("sk-1", "http://gpu-box:8888/v1/"), undefined)).toEqual({
      providerID: "unsloth",
      name: "Unsloth Studio",
      baseURL: "http://gpu-box:8888/v1",
      apiKey: "sk-1",
      includeUnloaded: false,
    })
  })

  test("it replaces a configured endpoint with the same ID, keeping its name and includeUnloaded", () => {
    expect(connectedEndpoint(key("sk-2", "http://gpu-box:8888/v1"), configured)).toEqual({
      providerID: "unsloth",
      name: "Studio on the desk",
      baseURL: "http://gpu-box:8888/v1",
      apiKey: "sk-2",
      includeUnloaded: true,
    })
  })

  test("without a connection the configured endpoint stays", () => {
    expect(connectedEndpoint(undefined, configured)).toBe(configured)
    expect(connectedEndpoint(undefined, undefined)).toBeUndefined()
  })

  test("a connection without a usable address keeps the configured address with its key", () => {
    expect(connectedEndpoint(key("sk-3", "not a url"), configured)).toEqual({ ...configured, apiKey: "sk-3" })
    expect(connectedEndpoint(key("sk-3"), configured)).toEqual({ ...configured, apiKey: "sk-3" })
    expect(connectedEndpoint(key("sk-3", 8888), undefined)).toBeUndefined()
  })

  test("a blank key sends none", () => {
    expect(connectedEndpoint(key("  ", "http://gpu-box:8888/v1"), undefined)?.apiKey).toBeUndefined()
  })
})
