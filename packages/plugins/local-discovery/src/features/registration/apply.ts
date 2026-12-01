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
export function applyInventory(providers: ProviderEditor, endpoint: Endpoint, models: readonly DiscoveredModel[]) {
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
      model.limit = { context: item.context, output: item.context }
    })
}
