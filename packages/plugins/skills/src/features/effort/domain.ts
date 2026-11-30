// A skill's `effort`, applied the way OpenCode applies a model variant: by its settings. OpenCode names a model's
// effort variants after the effort (`low`, `high`, ...) and puts `reasoningEffort` and the like in their settings, so a
// skill's effort works on exactly the models that offer it.

export interface VariantLike {
  readonly id: string
  readonly settings?: Readonly<Record<string, unknown>>
  readonly body?: Readonly<Record<string, unknown>>
}

/** Settings that belong to the model as a whole, which a variant can't change for one request. */
const modelWide = new Set(["compaction", "cache", "encoding"])

export type EffortResult =
  | { readonly kind: "apply"; readonly settings: Readonly<Record<string, unknown>> }
  | { readonly kind: "none"; readonly reason: string }

/** What a skill's effort means for a model, given the model's variants. */
export function effortFor(effort: string, variants: ReadonlyArray<VariantLike>): EffortResult {
  const variant = variants.find((item) => item.id === effort)
  if (variant === undefined)
    return { kind: "none", reason: `the model has no "${effort}" variant, so its effort isn't changed` }
  if (variant.body !== undefined && Object.keys(variant.body).length > 0)
    return { kind: "none", reason: `the model's "${effort}" variant changes the request body, which a plugin can't do` }
  const settings = Object.fromEntries(Object.entries(variant.settings ?? {}).filter(([key]) => !modelWide.has(key)))
  if (Object.keys(settings).length === 0)
    return { kind: "none", reason: `the model's "${effort}" variant has no settings to apply` }
  return { kind: "apply", settings }
}
