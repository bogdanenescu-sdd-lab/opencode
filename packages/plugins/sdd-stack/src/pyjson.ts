// Python's json.dumps, for the few places where a hash is taken over JSON text gen-harness wrote (the rule
// fingerprints, the configuration digest) or a text is cut from it: ", " and ": " between items (",", ": " with an
// indent), non-ASCII escaped, keys sorted on request. A number is written as JavaScript writes it; Python writes a
// float with a whole value as 1.0, which a parsed configuration can no longer tell apart.

export function pyDumps(value: unknown, options: { readonly indent?: number; readonly sortKeys?: boolean } = {}): string {
  return dump(value, options.indent, options.sortKeys ?? false, "")
}

function dump(value: unknown, indent: number | undefined, sortKeys: boolean, at: string): string {
  const inner = indent === undefined ? "" : `${at}${" ".repeat(indent)}`
  const open = (items: string[], left: string, right: string) => {
    if (items.length === 0) return `${left}${right}`
    if (indent === undefined) return `${left}${items.join(", ")}${right}`
    return `${left}\n${items.map((item) => inner + item).join(",\n")}\n${at}${right}`
  }
  if (Array.isArray(value)) return open(value.map((item) => dump(item, indent, sortKeys, inner)), "[", "]")
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined)
    const ordered = sortKeys ? entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : entries
    return open(
      ordered.map(([key, item]) => `${text(key)}: ${dump(item, indent, sortKeys, inner)}`),
      "{",
      "}",
    )
  }
  if (typeof value === "string") return text(value)
  if (value === true) return "true"
  if (value === false) return "false"
  if (value === null || value === undefined) return "null"
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : value > 0 ? "Infinity" : value < 0 ? "-Infinity" : "NaN"
  return text(String(value))
}

function text(value: string) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`)
}
