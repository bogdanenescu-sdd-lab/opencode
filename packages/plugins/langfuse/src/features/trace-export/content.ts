// Protects content before it is kept: secrets that look like secrets are replaced and long text is cut. This is a
// best-effort safeguard, not a guarantee: a secret in a shape these patterns don't know is not caught. It is applied
// where content enters the plugin, so nothing unprotected is ever stored or sent.

const redacted = "[REDACTED]"

// Quick patterns only. Each one must stay linear on long input, which `content.test.ts` checks with hostile text.
const tokens: ReadonlyArray<RegExp> = [
  // OpenAI, Anthropic and Langfuse style keys: sk-..., pk-lf-..., sk-ant-...
  /\b(?:sk|pk)-(?:lf-|ant-|proj-)?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  // JSON web tokens. Starting only at the beginning of a run of these characters, not inside one, keeps a long run
  // that is not a token from being rescanned from every position in it.
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
]

const privateKey = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
const authorization = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi
// A URL scheme is short, so its length is bounded: unbounded, a long run of letters and dots is rescanned from every
// position in it, which takes quadratic time.
const urlCredentials = /\b([a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/:@]+:[^\s/@]+@/gi
// `password: hunter2`, `OPENAI_API_KEY=...`, `"token": "..."`. The value is only replaced when it looks like a secret,
// so code such as `const token = await getToken()` is left alone.
const assignment =
  /(password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|authorization|credential)(["']?\s*[:=]\s*["']?)([^\s"'`,;&}\])(]{4,})/gi

function looksSecret(value: string) {
  return (value.length >= 6 && /\d/.test(value)) || (value.length >= 24 && /^[A-Za-z0-9+/=_-]+$/.test(value))
}

export function redact(text: string) {
  const withoutTokens = tokens.reduce((current, pattern) => current.replace(pattern, redacted), text)
  return withoutTokens
    .replace(privateKey, "[REDACTED private key]")
    .replace(authorization, `$1 ${redacted}`)
    .replace(urlCredentials, `$1${redacted}@`)
    .replace(assignment, (match, key: string, separator: string, value: string) =>
      looksSecret(value) ? `${key}${separator}${redacted}` : match,
    )
}

/** Cuts text to `max` characters and says how much was left out. */
export function truncate(text: string, max: number) {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  // Don't leave half of a surrogate pair at the end.
  const safe = /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
  return `${safe}\n… [truncated ${text.length - safe.length} characters]`
}

// Redaction runs on at most this much text, which is more than any allowed limit, so a huge tool output costs little.
const scanLimit = 250_000

/** Redacts secrets, then cuts to the limit. Redacting first means a secret is never left half-visible by the cut. */
export function protect(text: string, max: number) {
  return truncate(redact(text.length > scanLimit ? text.slice(0, scanLimit) : text), max)
}

/** A value for a Langfuse input or output attribute: JSON as it is, any other text as a JSON string. */
export function asJson(text: string) {
  try {
    JSON.parse(text)
    return text
  } catch {
    return JSON.stringify(text)
  }
}
