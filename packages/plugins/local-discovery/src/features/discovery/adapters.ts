import { Effect } from "effect"
import type { DiscoveryPorts } from "./ports.js"

/** Remote and tunnelled hosts can take seconds to answer. Discovery runs in the background, so waiting costs little. */
export function httpDiscovery(options: { readonly timeoutMs: number }): DiscoveryPorts {
  return {
    getJson: (url, apiKey) =>
      Effect.tryPromise({
        try: async () => {
          const response = await fetch(url, {
            headers: apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(options.timeoutMs),
          })
          if (response.status !== 200) throw new Error(`${url} answered HTTP ${response.status}`)
          return (await response.json()) as unknown
        },
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }),
  }
}
