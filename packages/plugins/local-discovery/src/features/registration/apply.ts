import type { ProviderEditor } from "@opencode/plugin/effect/provider"
import type { Model } from "@opencode/schema/model"
import type { Endpoint } from "../../shared/settings.js"
import type { DiscoveredModel } from "../discovery/domain.js"

/** The OpenAI-compatible package OpenCode's own local providers (vLLM, LM Studio, Ollama) use. */
export const providerPackage = "@opencode/ai/providers/openai-compatible"

/**
 * Lists one server's models as a provider. Settings in the user's config are applied after this, so a configured
 * `body`, `limit` or name still wins over what was discovered.
 */
export function applyInventory(
  providers: ProviderEditor,
  endpoint: Endpoint,
  models: readonly DiscoveredModel[],
  compactionBuffer: number,
) {
  // A server with nothing loaded has nothing to offer, and an empty provider would only clutter the model list.
  if (models.length === 0) return
  // Models the server stopped running disappear instead of failing when picked.
  for (const model of providers.get(endpoint.providerID)?.models.values() ?? [])
    providers.models.remove(endpoint.providerID, model.id)
  providers.update(endpoint.providerID, (provider) => {
    provider.name = endpoint.name
    provider.activation = "enabled"
    provider.package = providerPackage
    provider.settings = { baseURL: endpoint.baseURL, provider: endpoint.providerID, apiKey: endpoint.apiKey ?? "" }
  })
  for (const item of models)
    providers.models.update(endpoint.providerID, item.id, (model) => {
      // The ID is the server's own, which is what a Model.ID holds.
      model.modelID = item.id as Model.ID
      model.name = item.name
      // Servers do not report tool support, and an agent without tools can do nothing, so tools are assumed.
      model.capabilities = {
        tools: true,
        input: item.vision ? ["text", "image"] : ["text"],
        output: ["text"],
      }
      if (item.context === undefined) return
      // Servers report one window shared by prompt and reply. OpenCode fits each request's output limit to the room
      // the prompt leaves, so allowing the whole window lets a long reasoning reply finish instead of being cut off.
      const input = inputLimit(item.context, compactionBuffer)
      model.limit = { context: item.context, ...(input === undefined ? {} : { input }), output: item.context }
    })
}

// OpenCode's compaction reserve when `compaction.buffer` is unset (RESERVE_SHARE and RESERVE_MIN in
// packages/core/src/session/compaction.ts). Plugins cannot set the buffer itself, so the input limit is lowered until
// that reserve starts compaction where the buffer would.
const reserveShare = 0.15
const reserveMin = 16_000

/**
 * The input limit at which compaction starts with `buffer` of the window left free, or undefined when the default
 * reserve already leaves that much. Output limits are fitted to the context, not to this, so replies keep the window.
 */
export function inputLimit(context: number, buffer: number) {
  const start = Math.floor(context * (1 - buffer))
  // Compaction starts at the smaller of input × (1 − reserveShare) and input − reserveMin; the minimum applies only
  // to an input of at least twice reserveMin.
  const byShare = Math.ceil(start / (1 - reserveShare))
  const input = byShare < 2 * reserveMin ? byShare : Math.max(byShare, start + reserveMin)
  return input < context ? input : undefined
}
