import { Effect } from "effect"
import type { AzurePorts } from "./ports.js"

/** Requests to Azure Resource Manager, with a token from whichever Entra ID source the plugin uses. */
export function azureManagement(options: {
  readonly timeoutMs: number
  readonly token: AzurePorts["token"]
}): AzurePorts {
  return {
    token: options.token,
    request: (input) =>
      Effect.tryPromise({
        try: async () => {
          const response = await fetch(input.url, {
            method: input.method,
            headers: {
              authorization: `Bearer ${input.token}`,
              ...(input.body === undefined ? {} : { "content-type": "application/json" }),
            },
            body: input.body === undefined ? undefined : JSON.stringify(input.body),
            signal: AbortSignal.timeout(options.timeoutMs),
          })
          if (response.status !== 200)
            throw new Error(`${new URL(input.url).pathname} answered HTTP ${response.status}`)
          return (await response.json()) as unknown
        },
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }),
  }
}
