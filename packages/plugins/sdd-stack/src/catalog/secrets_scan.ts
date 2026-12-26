// Gate `secrets`: changed files must not contain credentials. Ported from gen-harness catalog/secrets_scan.py, which
// describes what is found: private keys and well-known token shapes, credentials in a URL or an Authorization header,
// quoted literals assigned to a sensitive name, the two-line `name:` / `value:` form of deployment descriptors, and
// unquoted values in configuration files. References and placeholders are never findings. The value is never printed.
//
// catalog.secrets: {extra_patterns: [regex], skip: [glob], config_extensions: [..]}

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { matches } from "../glob.js"
import { pyMatch, pyRegex } from "../pyregex.js"
import { fileLines, isFile, readText, settings, strings } from "./common.js"

const BUILTIN = [
  "-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----",
  "AKIA[0-9A-Z]{16}",
  "ghp_[A-Za-z0-9]{36}",
  "glpat-[A-Za-z0-9_.\\-]{20,}",
  "xox[baprs]-[A-Za-z0-9-]{10,}",
  "(?i)\\bsk_(live|test)_[A-Za-z0-9]{16,}",
  "\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{6,}", // JSON web token
  "https://hooks\\.slack\\.com/services/[A-Za-z0-9/]{20,}",
  "discord(?:app)?\\.com/api/webhooks/\\d+/[\\w-]{20,}",
  "[A-Za-z][A-Za-z0-9+.\\-]*://[^\\s/:@'\"<>${}]+:[^\\s/@'\"<>${}]{3,}@[^\\s/'\"]", // scheme://user:password@host
  "(?i)[?&;](?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?token)=[^&\\s'\"<>${}]{3,}",
  "(?i)authorization['\"]?\\s*[:=,]\\s*['\"]?(?:basic|bearer)\\s+[A-Za-z0-9+/._=\\-]{12,}",
]
const CONFIG_EXT = [".properties", ".env", ".yml", ".yaml", ".ini", ".conf", ".cfg", ".toml"]
const WORD = "(?:password|passwd|pwd|secret|token|api[_.\\-]?key|private[_.\\-]?key|credentials?)"
// The name must END in the sensitive word: `db.password`, `CLIENT_SECRET`, `api-key`; not `token_var`, `token.issuer`.
const NAME = `[A-Za-z0-9_.\\-]*?${WORD}`
const ASSIGNED = pyRegex(`(?i)^\\s*(?:export\\s+)?["']?(${NAME})["']?\\s*[:=]\\s*(.*?)\\s*$`)
// A quoted literal assigned to a name that CONTAINS the sensitive word, anywhere in a line of any file.
const QUOTED = pyRegex(`(?i)([A-Za-z0-9_.\\-]*${WORD}[A-Za-z0-9_.\\-]*)["']?\\s*(?::=|[:=])\\s*(["'])((?:(?!\\2).){8,})\\2`, "g")
// What follows the sensitive word when the value is not the credential itself: passwordField, secret_name, token_url.
const NOT_THE_SECRET = pyRegex(
  "(?i)(name|file|path|dir|url|uri|header|field|id|ids|type|length|size|ttl|expir\\w*|timeout|count|label|" +
    "placeholder|prefix|suffix|env|var|ref|class|policy|pattern|regex|format|endpoint|issuer|audience|" +
    "scope|claim|param|parameter|property|attribute|column|table|message|error|hint|title|text|help|" +
    "enabled|required|valid|validator|encoder|encoding|hash|hashed|algorithm|provider|manager|service|" +
    "store|generator|factory|handler|filter|strategy|mode|kind)$",
)
const PAIR_NAME = pyRegex(`(?i)^\\s*-?\\s*["']?name["']?\\s*[:=]\\s*["']?[A-Za-z0-9_.\\-]*${WORD}[A-Za-z0-9_.\\-]*["']?\\s*,?\\s*$`)
const PAIR_VALUE = pyRegex(`(?i)^\\s*["']?value["']?\\s*[:=]\\s*["']?(.*?)["']?\\s*,?\\s*$`)
const REFERENCE = pyRegex("^(\\$\\{[^}]*\\}|\\$[A-Za-z_][A-Za-z0-9_]*|\\{\\{.*\\}\\}|%[A-Za-z_][A-Za-z0-9_]*%|<[^>]*>|ENC\\(.*\\)|vault:.*|file:.*|classpath:.*)$")
const HARMLESS = pyRegex("(?i)^(|true|false|null|none|~|changeme|change-me|change_me|todo|xxx+|\\*+|example|placeholder|your[-_a-z0-9]*|secret|password|token|\\d{1,4})$")

/** A literal that could be a credential, not prose, a name or a reference. */
function looksSecret(raw: string) {
  const value = raw.trim()
  if ([...value].length < 8 || pyMatch(REFERENCE, value) || pyMatch(HARMLESS, value) || /\$\{|\{\{|%s|\{\}|\{\d\}/.test(value)) return false
  // A URL or a path (credentials inside a URL have their own rule).
  if (/^[a-z][a-z0-9+.\-]*:\/\//.test(value) || value.startsWith("/") || value.startsWith("./") || value.startsWith("../")) return false
  const digit = /\d/.test(value)
  const letter = /[A-Za-z]/.test(value)
  if (/\s/.test(value)) return digit && letter && /[^A-Za-z0-9\s.,]/.test(value)
  return digit && letter
}

function quotedSecret(line: string) {
  for (const match of line.matchAll(QUOTED)) {
    const tail = trim(match[1]?.split(new RegExp(WORD, "i")).at(-1) ?? "", "_.-")
    if (tail && NOT_THE_SECRET.test(tail)) continue
    if (looksSecret(match[3] ?? "")) return true
  }
  return false
}

function configValueIsSecret(line: string) {
  const start = line.trimStart()
  if (start.startsWith("#") || start.startsWith(";") || start.startsWith("//")) return false
  const match = pyMatch(ASSIGNED, line)
  if (!match) return false
  const value = trim((match[2] ?? "").split(" #")[0]?.trim() ?? "", "\"'")
  if ([...value].length < 6 || pyMatch(REFERENCE, value) || pyMatch(HARMLESS, value)) return false
  // A value built from references is not a literal secret.
  return !/\$\{|\{\{/.test(value)
}

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "secrets")
  const patterns = [...BUILTIN, ...strings(cfg.extra_patterns)].map((pattern) => pyRegex(pattern))
  const skip = strings(cfg.skip)
  const configExtensions = "config_extensions" in cfg ? strings(cfg.config_extensions) : CONFIG_EXT
  const hits: string[] = []
  for (const rel of context.changed) {
    const file = path.join(context.root, rel)
    if (!isFile(file) || matches(rel, skip)) continue
    const isConfig = configExtensions.some((extension) => rel.endsWith(extension)) || path.basename(rel).startsWith(".env")
    let previous = ""
    fileLines(readText(file)).forEach((line, index) => {
      const pair = pyMatch(PAIR_NAME, previous) ? pyMatch(PAIR_VALUE, line) : null
      if (
        patterns.some((pattern) => pattern.test(line)) ||
        quotedSecret(line) ||
        (pair && looksSecret(pair[1] ?? "")) ||
        (isConfig && configValueIsSecret(line))
      )
        hits.push(`${rel}:${index + 1}: possible secret (value not shown)`)
      previous = line
    })
  }
  return new GateResult("secrets", hits.length === 0, hits.length > 0 ? "possible secrets found" : "no secrets found", hits.slice(0, 30).join("\n"))
}

/** Python's str.strip(chars). */
function trim(text: string, chars: string) {
  let start = 0
  let end = text.length
  while (start < end && chars.includes(text.charAt(start))) start++
  while (end > start && chars.includes(text.charAt(end - 1))) end--
  return text.slice(start, end)
}

export const GATES = { secrets: gate }
