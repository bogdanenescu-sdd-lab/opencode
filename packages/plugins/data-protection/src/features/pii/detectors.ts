import { GENERAL_LABELS, SCHEMES } from "./national-ids.js"

/**
 * The kinds of personal data found. Each detector checks what a pattern finds before calling it a match: a checksum,
 * a valid date or range, so code, version numbers and timestamps are left alone.
 */
export const detectorNames = ["email", "phone", "iban", "card", "ip", "national-id"] as const
export type DetectorName = (typeof detectorNames)[number]

export interface Match {
  readonly kind: DetectorName
  readonly start: number
  readonly end: number
  readonly value: string
}

/** The placeholder label of each kind: `[EMAIL_1]`. */
export const labels: Record<DetectorName, string> = {
  email: "EMAIL",
  phone: "PHONE",
  iban: "IBAN",
  card: "CARD",
  ip: "IP",
  "national-id": "NATIONAL_ID",
}

/** A pattern and the check of what it finds, or a finder of its own where one pattern is not enough. */
type Detector =
  | { readonly pattern: RegExp; readonly valid: (value: string) => boolean }
  | { readonly find: (text: string) => { start: number; end: number; value: string }[] }

const detectors: Record<DetectorName, Detector> = {
  email: { pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, valid: () => true },
  // International numbers only: a bare run of digits in code is far more often an ID or a count.
  phone: {
    pattern: /\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){1,2}(?:[ .-]?\d{2,4}){1,4}/g,
    valid: (value) => digits(value).length >= 8 && digits(value).length <= 15,
  },
  iban: { pattern: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g, valid: validIban },
  card: { pattern: /\b(?:\d{4}[ -]){3}\d{1,7}\b|\b\d{15,16}\b/g, valid: validCard },
  ip: { pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, valid: publicIPv4 },
  // A national identification number of any EU member state (national-ids.ts).
  "national-id": { find: nationalIds },
}

/** Every match of the chosen kinds, earliest first, without overlaps: an earlier or longer match wins. */
export function findMatches(text: string, kinds: readonly DetectorName[]): Match[] {
  const found = kinds.flatMap((kind) => {
    const detector = detectors[kind]
    if ("find" in detector) return detector.find(text).map((match) => ({ kind, ...match }))
    return [...text.matchAll(detector.pattern)].flatMap((match) =>
      detector.valid(match[0]) ? [{ kind, start: match.index, end: match.index + match[0].length, value: match[0] }] : [],
    )
  })
  const sorted = found.toSorted((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  return sorted.reduce<Match[]>((kept, match) => {
    const last = kept[kept.length - 1]
    return last && match.start < last.end ? kept : [...kept, match]
  }, [])
}

function digits(value: string) {
  return value.replace(/\D/g, "")
}

/** ISO 13616: move the first four characters to the end, turn letters into numbers, and the remainder by 97 is 1. */
function validIban(value: string) {
  const compact = value.replace(/ /g, "")
  if (compact.length < 15 || compact.length > 34) return false
  const rearranged = compact.slice(4) + compact.slice(0, 4)
  const remainder = [...rearranged].reduce((total, char) => {
    const code = /[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char
    return [...code].reduce((sum, digit) => (sum * 10 + Number(digit)) % 97, total)
  }, 0)
  return remainder === 1
}

/** A card number: 13 to 19 digits starting as card networks do, passing the Luhn check. */
function validCard(value: string) {
  const number = digits(value)
  if (number.length < 13 || number.length > 19 || !/^[3456]/.test(number)) return false
  const sum = [...number].reverse().reduce((total, char, index) => {
    const digit = Number(char)
    if (index % 2 === 0) return total + digit
    return total + (digit * 2 > 9 ? digit * 2 - 9 : digit * 2)
  }, 0)
  return sum % 10 === 0
}

/** A public IPv4 address. Private, loopback, link-local, documentation and special ranges are not personal data. */
function publicIPv4(value: string) {
  const octets = value.split(".").map(Number)
  if (octets.some((octet) => octet > 255)) return false
  const [a = 0, b = 0, c = 0] = octets
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113))
    return false
  return true
}

/**
 * National identification numbers of the EU member states (national-ids.ts): every state's pattern and checks. One whose
 * checks alone would also pass ordinary numbers counts only after a word that names it, within 40 characters before.
 */
function nationalIds(text: string) {
  const seen = new Set<string>()
  return Object.values(SCHEMES).flatMap((scheme) => {
    // A label is whole words: "id no" names a number, "did not" does not.
    const escaped = [...scheme.names, ...GENERAL_LABELS].map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    const labelled = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${escaped.join("|")})(?![\\p{L}\\p{N}])`, "iu")
    return [...text.matchAll(scheme.pattern)].flatMap((match) => {
      const value = match[0]
      const start = match.index
      const key = `${start}:${value}`
      // Digits that continue a decimal number (0.1055613458) are no identifier.
      if (seen.has(key) || /\d[.,]$/.test(text.slice(Math.max(0, start - 2), start)) || !scheme.valid(value)) return []
      const needsLabel = typeof scheme.needsLabel === "function" ? scheme.needsLabel(value) : scheme.needsLabel === true
      if (needsLabel && !labelled.test(text.slice(Math.max(0, start - 40), start))) return []
      seen.add(key)
      return [{ start, end: start + value.length, value }]
    })
  })
}
