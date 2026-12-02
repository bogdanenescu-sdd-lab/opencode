import path from "path"
import { Result, Schema } from "effect"

/** Where the decision is documented, such as the data processing agreement. Shown in reports. */
const evidence = Schema.optionalKey(Schema.String)

/**
 * One allowed provider and the rule that keeps its processing in the EU.
 * - `trusted`: the organisation checked the provider's contract and set-up itself, such as a provider that only hosts
 *   in the EU or a server it runs.
 * - `amazon-bedrock`: requests must go to one of `regions` (by default the regions of EU member states), and models
 *   must be regional or use `eu.` inference profiles.
 * - `google-vertex`: requests must go to one of `locations` (by default `eu` and the locations in EU member states).
 * - `host`: the provider's endpoint must be one of `hosts`, or with `private` a local or private-network address.
 * - `azure`: the resource must be in one of `locations` (by default Azure regions in EU member states), and each
 *   model's deployment of one of `deploymentTypes` (by default Standard, Provisioned and Data Zone), as Azure Resource
 *   Manager reports them.
 */
const ProviderRule = Schema.Union([
  Schema.Struct({ rule: Schema.Literal("trusted"), evidence }),
  Schema.Struct({
    rule: Schema.Literal("amazon-bedrock"),
    regions: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMinLength(1))),
    evidence,
  }),
  Schema.Struct({
    rule: Schema.Literal("host"),
    hosts: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMinLength(1))),
    private: Schema.optionalKey(Schema.Boolean),
    evidence,
  }),
  Schema.Struct({
    rule: Schema.Literal("azure"),
    locations: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMinLength(1))),
    deploymentTypes: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMinLength(1))),
    evidence,
  }),
  Schema.Struct({
    rule: Schema.Literal("google-vertex"),
    locations: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMinLength(1))),
    evidence,
  }),
])

const PolicyFile = Schema.Struct({
  providers: Schema.Record(Schema.String, ProviderRule),
})

export type ProviderRule = typeof ProviderRule.Type
export type Policy = typeof PolicyFile.Type

/** The policy's file name, next to OpenCode's system configuration that the EU profile is installed as. */
export const policyFileName = "eu-residency.jsonc"

export type PolicyResult =
  | { readonly status: "off" }
  | { readonly status: "invalid"; readonly path: string; readonly error: string }
  | { readonly status: "on"; readonly path: string; readonly policy: Policy }

/**
 * Reads the policy an administrator wrote. No file means the plugin is off; a file that cannot be read as a policy
 * is reported rather than ignored, so a typo never quietly allows everything.
 */
export async function readPolicy(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform) {
  const file = policyPath(env, platform)
  const handle = Bun.file(file)
  if (!(await handle.exists())) return { status: "off" } satisfies PolicyResult
  return parsePolicy(file, await handle.text())
}

export function parsePolicy(file: string, text: string): PolicyResult {
  const parsed = parseJsonc(text)
  if (!parsed.ok) return { status: "invalid", path: file, error: parsed.error }
  const decoded = Schema.decodeUnknownResult(PolicyFile)(parsed.value, { onExcessProperty: "error" })
  if (Result.isFailure(decoded)) return { status: "invalid", path: file, error: decoded.failure.message }
  return { status: "on", path: file, policy: decoded.success }
}

/** `OPENCODE_EU_RESIDENCY_POLICY` names another file, for a trial before the system copy is deployed. */
export function policyPath(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform) {
  const explicit = env.OPENCODE_EU_RESIDENCY_POLICY?.trim()
  if (explicit) return explicit
  // OpenCode's system configuration folder, as OpenCode itself finds it.
  if (platform === "win32") return path.win32.join(env.ProgramData || "C:\\ProgramData", "opencode", policyFileName)
  if (platform === "darwin") return path.posix.join("/Library/Application Support/opencode", policyFileName)
  return path.posix.join("/etc/opencode", policyFileName)
}

function parseJsonc(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: Bun.JSONC.parse(text) }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) }
  }
}
