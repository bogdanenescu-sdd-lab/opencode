import type { Effect } from "effect"

export interface DiscoveryPorts {
  /** A GET that fails on anything but a 200 with a JSON body. */
  readonly getJson: (url: string, apiKey: string | undefined) => Effect.Effect<unknown, Error>
}
