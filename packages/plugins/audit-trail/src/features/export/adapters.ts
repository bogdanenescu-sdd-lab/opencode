import { Effect } from "effect"
import type { Send } from "./use-case.js"

/** OTLP/HTTP with a JSON body to a collector's logs address. */
export function otlpSender(options: {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly timeoutMs: number
}): Send {
  return (body) =>
    Effect.tryPromise({
      try: async () => {
        const response = await fetch(options.url, {
          method: "POST",
          headers: { ...options.headers, "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(options.timeoutMs),
        })
        if (response.status < 200 || response.status >= 300)
          throw new Error(`the collector answered HTTP ${response.status}`)
      },
      catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    })
}
