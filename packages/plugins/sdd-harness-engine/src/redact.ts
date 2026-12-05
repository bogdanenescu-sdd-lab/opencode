// Secrets do not stay in what the harness keeps: transcripts, gate output and failure texts are stored for people to
// read and handed to the next attempt, so anything that looks like a credential is replaced before it is kept.
// Ported from gen-harness redact.py.
//
// Replaced are well-known token shapes, private keys, values assigned to a name such as password, secret, token or
// api key, and the values of this process's own secret-looking environment variables.

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"

export const MARK = "[redacted]"
const KEY = "(?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----"
const SHAPES = [
  `-----BEGIN ${KEY}.*?(?:-----END ${KEY}|$)`,
  "AKIA[0-9A-Z]{16}",
  "gh[pousr]_[A-Za-z0-9]{36,}",
  "glpat-[A-Za-z0-9_.\\-]{20,}",
  "xox[baprs]-[A-Za-z0-9-]{10,}",
  "\\bsk-[A-Za-z0-9_\\-]{20,}",
  "(?i:\\bsk_(?:live|test)_[A-Za-z0-9]{16,})",
  "\\beyJ[A-Za-z0-9_\\-]{10,}\\.[A-Za-z0-9_\\-]{10,}\\.[A-Za-z0-9_\\-]{6,}",
  "(?i:\\bbearer\\s+[A-Za-z0-9._\\-+/=]{20,})",
]
// One alternation, as in gen-harness: where shapes overlap, the leftmost match wins and is replaced as a whole.
const SHAPE = new RegExp(SHAPES.map((shape) => `(?:${shape})`).join("|"), "gs")
// The name, the separator and an optional (possibly JSON-escaped) quote are kept; only the value goes.
const NAMES = "pass(?:word|wd)|pwd|secret|token|api[_.\\-]?key|private[_.\\-]?key|credentials?"
const ASSIGNED = new RegExp(`((?:${NAMES})\\\\?["']?\\s*[:=]\\s*\\\\?["']?)([^\\s"'\\\\,;}{\\[\\]$<>(][^\\s"'\\\\,;}]{7,})`, "gi")
const SECRET_NAME = /(pass(word|wd)?|pwd|secret|token|api[_-]?key|private[_-]?key|credential)/i
const HARMLESS = /^(true|false|null|none|changeme|placeholder|example|redacted|\*+|x+|\d{1,6})$/i

export function text(value: string, env: Record<string, string | undefined> = process.env) {
  if (!value) return value
  const withoutEnv = envValues(env).reduce((out, secret) => out.replaceAll(secret, MARK), value)
  return withoutEnv.replace(SHAPE, MARK).replace(ASSIGNED, (whole, name: string, secret: string) => (keep(secret) ? whole : name + MARK))
}

/** Redacts a text file in place; true when something was replaced. */
export function file(target: string, env: Record<string, string | undefined> = process.env) {
  if (!existsSync(target) || !statSync(target).isFile()) return false
  const before = readFileSync(target, "utf8")
  const after = text(before, env)
  if (after === before) return false
  writeFileSync(target, after)
  return true
}

export const KEPT = ["transcript.jsonl", "transcript.txt", "handover.md"]

export function folder(dir: string, names = KEPT, env: Record<string, string | undefined> = process.env) {
  return names.filter((name) => file(path.join(dir, name), env))
}

/** A placeholder, something already replaced, or code (a call) is not a credential. */
function keep(value: string) {
  return HARMLESS.test(value) || value.startsWith(MARK) || value.includes("(")
}

/** The values of secret-looking environment variables, longest first, so a longer one is never cut by a shorter. */
function envValues(env: Record<string, string | undefined>) {
  return [
    ...new Set(
      Object.entries(env)
        .filter(([key, value]) => value !== undefined && SECRET_NAME.test(key) && value.length >= 8 && !HARMLESS.test(value))
        .map(([, value]) => value as string),
    ),
  ].sort((left, right) => right.length - left.length)
}
