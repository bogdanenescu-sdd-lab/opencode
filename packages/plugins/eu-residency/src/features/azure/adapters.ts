import { Effect } from "effect"
import type { AzurePorts } from "./ports.js"

/**
 * Azure Resource Manager through the Azure CLI's sign-in, as OpenCode's own Azure provider uses for Entra ID. The
 * token is asked for each time, so the CLI refreshes it; it is never stored.
 */
export function azureCli(options: { readonly timeoutMs: number; readonly command?: string }): AzurePorts {
  return {
    token: () =>
      Effect.tryPromise({
        try: async () => {
          const process = Bun.spawn(
            [
              options.command ?? "az",
              "account",
              "get-access-token",
              "--resource",
              "https://management.azure.com",
              "--output",
              "json",
            ],
            { stdout: "pipe", stderr: "pipe", timeout: options.timeoutMs },
          )
          const [stdout, stderr, code] = await Promise.all([
            new Response(process.stdout).text(),
            new Response(process.stderr).text(),
            process.exited,
          ])
          if (code !== 0) throw new Error(`az account get-access-token failed: ${stderr.trim() || `exit ${code}`}`)
          const answer: unknown = JSON.parse(stdout)
          if (typeof answer !== "object" || answer === null || !("accessToken" in answer))
            throw new Error("az account get-access-token returned no token")
          return String(answer.accessToken)
        },
        catch: toError,
      }),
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
        catch: toError,
      }),
  }
}

function toError(cause: unknown) {
  // A missing az binary surfaces as a spawn error; say what to install.
  if (cause instanceof Error && /ENOENT|not found/i.test(cause.message))
    return new Error("the Azure CLI (az) is not installed, so the Azure deployments cannot be checked")
  return cause instanceof Error ? cause : new Error(String(cause))
}
