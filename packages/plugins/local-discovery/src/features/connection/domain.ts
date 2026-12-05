import type { Credential } from "@opencode/schema/credential"
import type { Form } from "@opencode/schema/form"
import { type Endpoint, parseBase } from "../../shared/settings.js"

/**
 * The `/connect` entry. Each connection is one Unsloth Studio installation with its own endpoint and key; the active
 * one is listed as this provider.
 */
export const integrationID = "unsloth"
export const integrationName = "Unsloth Studio"

/** Asked before the key. OpenCode keeps the answer with the key, as the connection's metadata. */
export const endpointForm: Form.Fields = [
  {
    type: "string",
    key: "baseURL",
    title: "API endpoint",
    description: "The OpenAI-compatible address of this Unsloth Studio, ending in /v1",
    placeholder: "http://host:8888/v1",
    format: "uri",
    pattern: "^https?://",
    required: true,
  },
]

/**
 * The endpoint of the active connection, with its own address and key. A connection replaces an endpoint configured
 * under the same provider ID, keeping its name and `includeUnloaded`, as a key saved with `/connect` wins over config
 * elsewhere in OpenCode. Without a connection, or with one that has no usable address, the configured endpoint stays.
 */
export function connectedEndpoint(credential: Credential.Value | undefined, configured: Endpoint | undefined) {
  if (credential?.type !== "key") return configured
  const answered = credential.metadata?.baseURL
  const baseURL = (typeof answered === "string" ? parseBase(answered) : undefined) ?? configured?.baseURL
  if (baseURL === undefined) return undefined
  const apiKey = credential.key.trim()
  const endpoint: Endpoint = {
    providerID: integrationID,
    name: configured?.name ?? integrationName,
    baseURL,
    ...(apiKey === "" ? {} : { apiKey }),
    includeUnloaded: configured?.includeUnloaded ?? false,
  }
  return endpoint
}
