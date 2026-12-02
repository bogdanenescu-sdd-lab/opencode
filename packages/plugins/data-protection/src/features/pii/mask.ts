import { findMatches, labels, type DetectorName } from "./detectors.js"

/**
 * One request's placeholders: the same value gets the same placeholder everywhere in the request, so the model can
 * still tell two people apart. Counts are kept by kind for the log; values never leave this object.
 */
export class Placeholders {
  private readonly byValue = new Map<string, string>()
  private readonly next = new Map<DetectorName, number>()
  readonly counts = new Map<DetectorName, number>()

  label(kind: DetectorName, value: string) {
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1)
    const key = `${kind}\u0000${value}`
    const existing = this.byValue.get(key)
    if (existing) return existing
    const number = (this.next.get(kind) ?? 0) + 1
    this.next.set(kind, number)
    const placeholder = `[${labels[kind]}_${number}]`
    this.byValue.set(key, placeholder)
    return placeholder
  }
}

/** A text with each match replaced by its placeholder. */
export function maskText(text: string, kinds: readonly DetectorName[], placeholders: Placeholders) {
  const matches = findMatches(text, kinds)
  if (matches.length === 0) return text
  // Numbered in reading order, then replaced from the end so earlier positions stay valid.
  const labelled = matches.map((match) => ({ ...match, placeholder: placeholders.label(match.kind, match.value) }))
  return labelled.reduceRight(
    (result, match) => result.slice(0, match.start) + match.placeholder + result.slice(match.end),
    text,
  )
}

/**
 * Fields that identify or describe content rather than hold it. Changing them would break the request: tool calls
 * are matched to their results by ID, media is base64, and encrypted parts are opaque.
 */
const structural = new Set([
  "type",
  "id",
  "toolCallId",
  "toolCallID",
  "name",
  "namespace",
  "mediaType",
  "mimeType",
  "data",
  "encrypted",
  "metadata",
  "providerOptions",
  "providerMetadata",
  "native",
])

/** Every string in a request part, masked, leaving structural fields as they are. Returns a copy. */
export function maskDeep<T>(value: T, kinds: readonly DetectorName[], placeholders: Placeholders): T {
  return walk(value, kinds, placeholders) as T
}

function walk(value: unknown, kinds: readonly DetectorName[], placeholders: Placeholders): unknown {
  if (typeof value === "string") return maskText(value, kinds, placeholders)
  if (Array.isArray(value)) return value.map((item) => walk(item, kinds, placeholders))
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, structural.has(key) ? item : walk(item, kinds, placeholders)]),
  )
}

/** The counts as one line for the log: `2 email, 1 iban`. Never the values. */
export function describeCounts(counts: ReadonlyMap<DetectorName, number>) {
  return [...counts.entries()].map(([kind, count]) => `${count} ${kind}`).join(", ")
}
