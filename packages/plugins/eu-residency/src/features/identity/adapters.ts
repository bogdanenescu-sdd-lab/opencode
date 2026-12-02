import { Effect } from "effect"
import type { Source } from "./domain.js"

/** The endpoints OpenCode cannot change at runtime, overridable for tests. */
export interface IdentityOptions {
  readonly timeoutMs: number
  readonly azCommand?: string
  readonly imdsEndpoint?: string
}

/**
 * Asks the source for a token for `scope` and returns Entra's answer as it came. Nothing is stored here; the use case
 * keeps tokens in memory until they near expiry.
 */
export function requestToken(source: Source, scope: string, options: IdentityOptions) {
  return Effect.tryPromise({
    try: (): Promise<unknown> => {
      if (source.kind === "cli") return cliToken(scope, options)
      if (source.kind === "workload") return workloadToken(source, scope, options)
      // Managed identity endpoints take the resource, not the scope.
      const resource = scope.replace(/\/\.default$/, "")
      if (source.kind === "app-service") {
        const url = new URL(source.endpoint)
        url.searchParams.set("resource", resource)
        url.searchParams.set("api-version", "2019-08-01")
        if (source.clientID) url.searchParams.set("client_id", source.clientID)
        return getJson(url.href, { "x-identity-header": source.header }, options)
      }
      const url = new URL(options.imdsEndpoint ?? "http://169.254.169.254/metadata/identity/oauth2/token")
      url.searchParams.set("api-version", "2018-02-01")
      url.searchParams.set("resource", resource)
      if (source.clientID) url.searchParams.set("client_id", source.clientID)
      return getJson(url.href, { metadata: "true" }, options)
    },
    catch: (cause) => toError(cause, source),
  })
}

async function workloadToken(source: Extract<Source, { kind: "workload" }>, scope: string, options: IdentityOptions) {
  // The file is rotated by the platform, so it is read for each token.
  const assertion = (await Bun.file(source.tokenFile).text()).trim()
  const response = await fetch(`${source.authority}/${source.tenantID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: source.clientID,
      scope,
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion,
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  return answer(response, "Entra ID")
}

async function cliToken(scope: string, options: IdentityOptions) {
  const child = Bun.spawn(
    [options.azCommand ?? "az", "account", "get-access-token", "--scope", scope, "--output", "json"],
    { stdout: "pipe", stderr: "pipe", timeout: options.timeoutMs },
  )
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (code !== 0) throw new Error(`az account get-access-token failed: ${stderr.trim() || `exit ${code}`}`)
  const parsed: unknown = JSON.parse(stdout)
  if (typeof parsed !== "object" || parsed === null || !("accessToken" in parsed))
    throw new Error("az account get-access-token returned no token")
  // The CLI spells Entra's fields its own way.
  return {
    access_token: parsed.accessToken,
    ...("expires_on" in parsed ? { expires_on: parsed.expires_on } : {}),
  }
}

async function getJson(url: string, headers: Record<string, string>, options: IdentityOptions) {
  return answer(
    await fetch(url, { headers, signal: AbortSignal.timeout(options.timeoutMs) }),
    "the managed identity endpoint",
  )
}

async function answer(response: Response, from: string) {
  if (response.status !== 200) {
    // Entra and the managed identity endpoints explain refusals in `error_description` or `message`.
    const body = await response.text()
    const reason = /"(?:error_description|message)"\s*:\s*"([^"]{1,300})/.exec(body)?.[1]
    throw new Error(`${from} answered HTTP ${response.status}${reason ? `: ${reason}` : ""}`)
  }
  return (await response.json()) as unknown
}

function toError(cause: unknown, source: Source) {
  if (source.kind === "cli" && cause instanceof Error && /ENOENT|not found/i.test(cause.message))
    return new Error("the Azure CLI (az) is not installed")
  return cause instanceof Error ? cause : new Error(String(cause))
}
