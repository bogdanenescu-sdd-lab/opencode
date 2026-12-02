import { Schema } from "effect"

export const scopes = {
  management: "https://management.azure.com/.default",
  cognitive: "https://cognitiveservices.azure.com/.default",
  foundry: "https://ai.azure.com/.default",
} as const

/**
 * Where an Entra ID token comes from.
 * - `workload`: a federated token file (Kubernetes workload identity, GitHub Actions and similar) exchanged at Entra.
 * - `app-service`: the managed identity endpoint App Service, Functions and Container Apps provide.
 * - `imds`: the managed identity of an Azure VM or AKS node, from the instance metadata service.
 * - `cli`: the Azure CLI's sign-in.
 */
export type Source =
  | {
      readonly kind: "workload"
      readonly tenantID: string
      readonly clientID: string
      readonly tokenFile: string
      readonly authority: string
    }
  | { readonly kind: "app-service"; readonly endpoint: string; readonly header: string; readonly clientID?: string }
  | { readonly kind: "imds"; readonly clientID?: string }
  | { readonly kind: "cli" }

export type Mode = "auto" | "workload" | "managed" | "cli"

export type SourceResult =
  | { readonly ok: true; readonly source: Source; readonly signsRequests: boolean }
  | { readonly ok: false; readonly error: string }

/**
 * Picks the token source from the environment. `OPENCODE_AZURE_IDENTITY` names one; without it, a workload identity
 * or App Service identity the environment describes is used, and otherwise the Azure CLI. The instance metadata
 * service is used only when asked for, so a laptop never probes for it. Model requests are signed only when the
 * variable is set: otherwise the Azure provider keeps the sign-in its user chose.
 */
export function selectSource(env: Readonly<Record<string, string | undefined>>): SourceResult {
  const requested = env.OPENCODE_AZURE_IDENTITY?.trim()
  const mode = requested || "auto"
  if (!["auto", "workload", "managed", "cli"].includes(mode))
    return { ok: false, error: `OPENCODE_AZURE_IDENTITY must be auto, workload, managed or cli, not "${mode}"` }
  const signsRequests = requested !== undefined && requested !== "" && mode !== "cli"
  const clientID = nonEmpty(env.AZURE_CLIENT_ID)
  const workload = workloadSource(env, clientID)
  const endpoint = nonEmpty(env.IDENTITY_ENDPOINT)
  const header = nonEmpty(env.IDENTITY_HEADER)
  const appService =
    endpoint && header
      ? { kind: "app-service" as const, endpoint, header, ...(clientID ? { clientID } : {}) }
      : undefined
  if (mode === "workload")
    return workload
      ? { ok: true, source: workload, signsRequests }
      : {
          ok: false,
          error: "workload identity needs AZURE_FEDERATED_TOKEN_FILE, AZURE_CLIENT_ID and AZURE_TENANT_ID",
        }
  if (mode === "managed")
    return {
      ok: true,
      source: appService ?? { kind: "imds", ...(clientID ? { clientID } : {}) },
      signsRequests,
    }
  if (mode === "cli") return { ok: true, source: { kind: "cli" }, signsRequests }
  return { ok: true, source: workload ?? appService ?? { kind: "cli" }, signsRequests }
}

/** The scope a model request needs: Foundry's for its project endpoints, Cognitive Services' for the rest. */
export function requestScope(url: string) {
  const target = new URL(url)
  return target.hostname.endsWith(".services.ai.azure.com") && !target.pathname.startsWith("/models")
    ? scopes.foundry
    : scopes.cognitive
}

/** Entra's token answer, and the managed identity endpoints' older form with `expires_on`. */
export const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
  expires_on: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
})

export interface Token {
  readonly value: string
  /** Milliseconds since the epoch. */
  readonly expiresAt: number
}

/** When a token answered at `now` expires; an answer without one is treated as valid for five minutes. */
export function expiresAt(answer: typeof TokenAnswer.Type, now: number) {
  if (answer.expires_on !== undefined) {
    const seconds = Number(answer.expires_on)
    if (Number.isFinite(seconds)) return seconds * 1000
  }
  const seconds = Number(answer.expires_in ?? 300)
  return now + (Number.isFinite(seconds) ? seconds : 300) * 1000
}

/** A token is reused until five minutes before it expires, so a request never carries one about to lapse. */
export function fresh(token: Token | undefined, now: number): token is Token {
  return token !== undefined && token.expiresAt - now > 5 * 60_000
}

function workloadSource(env: Readonly<Record<string, string | undefined>>, clientID: string | undefined) {
  const tokenFile = nonEmpty(env.AZURE_FEDERATED_TOKEN_FILE)
  const tenantID = nonEmpty(env.AZURE_TENANT_ID)
  if (!tokenFile || !tenantID || !clientID) return undefined
  const authority = (nonEmpty(env.AZURE_AUTHORITY_HOST) ?? "https://login.microsoftonline.com").replace(/\/+$/, "")
  return { kind: "workload" as const, tenantID, clientID, tokenFile, authority }
}

function nonEmpty(value: string | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}
