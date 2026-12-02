import type { Effect } from "effect"

export interface AzurePorts {
  /** An Entra ID token for Azure Resource Manager. */
  readonly token: () => Effect.Effect<string, Error>
  /** A request that fails on anything but a 200 with a JSON body. */
  readonly request: (input: {
    readonly method: "GET" | "POST"
    readonly url: string
    readonly token: string
    readonly body?: unknown
  }) => Effect.Effect<unknown, Error>
}
