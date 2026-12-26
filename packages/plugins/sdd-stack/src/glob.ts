// Path glob matching for task paths: `**/` matches zero or more folders, `**` anything, `*` within one path segment,
// `?` one character. Ported from gen-harness globmatch.py.

const cache = new Map<string, RegExp>()

export function globToRegex(pattern: string) {
  const cached = cache.get(pattern)
  if (cached) return cached
  const parts: string[] = []
  for (let index = 0; index < pattern.length; index++) {
    if (pattern.startsWith("**/", index)) {
      parts.push("(?:.*/)?")
      index += 2
      continue
    }
    if (pattern.startsWith("**", index)) {
      parts.push(".*")
      index += 1
      continue
    }
    const char = pattern.charAt(index)
    parts.push(char === "*" ? "[^/]*" : char === "?" ? "[^/]" : escape(char))
  }
  const regex = new RegExp(`^${parts.join("")}$`, "s")
  cache.set(pattern, regex)
  return regex
}

export function matches(file: string, patterns: Iterable<string>) {
  const normal = file.replaceAll("\\", "/").replace(/^\.\//, "")
  return [...patterns].some((pattern) => globToRegex(pattern).test(normal))
}

/** Longest literal folder prefix of a glob (used to list existing files). */
export function baseDir(pattern: string) {
  const segments = pattern.split("/")
  const literal = segments.slice(0, firstWild(segments))
  const last = literal.at(-1) ?? ""
  return (literal.length === segments.length && last.includes(".") ? literal.slice(0, -1) : literal).join("/")
}

/** Longest wildcard-free leading path of a glob: `scripts/**` gives `scripts`, `Makefile` itself, `**` nothing. */
export function staticRoot(pattern: string) {
  const segments = pattern.split("/")
  return segments.slice(0, firstWild(segments)).join("/")
}

function firstWild(segments: string[]) {
  const index = segments.findIndex((segment) => /[*?[]/.test(segment))
  return index === -1 ? segments.length : index
}

function escape(char: string) {
  return /[.*+?^${}()|[\]\\/-]/.test(char) ? `\\${char}` : char
}

/** Python's fnmatch.fnmatchcase: `*` anything (slashes included), `?` one character, `[seq]` and `[!seq]` sets. */
export function fnmatch(name: string, pattern: string) {
  return fnmatchRegex(pattern).test(name)
}

const fnmatchCache = new Map<string, RegExp>()

function fnmatchRegex(pattern: string) {
  const cached = fnmatchCache.get(pattern)
  if (cached) return cached
  const out: string[] = []
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern.charAt(index)
    if (char === "*") out.push("[\\s\\S]*")
    else if (char === "?") out.push("[\\s\\S]")
    else if (char === "[") {
      const end = closing(pattern, index)
      if (end === -1) out.push("\\[")
      else {
        const body = pattern.slice(index + 1, end)
        const negated = body.startsWith("!")
        const set = (negated ? body.slice(1) : body).replace(/\\/g, "\\\\").replace(/\]/g, "\\]").replace(/\^/g, "\\^")
        out.push(`[${negated ? "^" : ""}${set}]`)
        index = end
      }
    } else out.push(escape(char))
  }
  const regex = new RegExp(`^${out.join("")}$`)
  fnmatchCache.set(pattern, regex)
  return regex
}

/** Where a `[` set closes, as Python's fnmatch reads it (a `]` right after `[` or `[!` belongs to the set). */
function closing(pattern: string, start: number) {
  let index = start + 1
  if (pattern.charAt(index) === "!") index++
  if (pattern.charAt(index) === "]") index++
  const end = pattern.indexOf("]", index)
  return end
}
