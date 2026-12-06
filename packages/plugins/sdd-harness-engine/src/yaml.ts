// Reads YAML with Bun's YAML 1.2 parser, keeping or guarding the meaning gen-harness's PyYAML (YAML 1.1) gave it:
// there an unquoted yes, no, on or off is true or false, while YAML 1.2 reads it as text.
//
//   * The harness's own files (engine defaults, profiles, project files): such a value is refused and the message says
//     which setting holds it, so no setting silently changes meaning between the two engines. A quoted 'yes' is text.
//   * Documents and other files written by people and models (front matter, pipeline files): their values keep
//     gen-harness's meaning (parseYaml11).
//
// Which occurrences are unquoted is decided per occurrence: a line-based pass finds them as values, list items, flow
// items and keys, outside comments and block scalars, and rewrites them to true and false before parsing.

export class ConfigError extends Error {}

const WORD = "yes|Yes|YES|no|No|NO|on|On|ON|off|Off|OFF"
const TRUE11 = new Set(["yes", "Yes", "YES", "on", "On", "ON"])
// After `key: `, `- `, `[`, `{` or `,`; followed by the end of the line, a comment, or the end of a flow item.
const VALUE = new RegExp(`((?:^|[\\[{,]|:|^\\s*-)\\s*)(${WORD})(?=\\s*(?:#.*)?$|\\s*[,\\]}])`, "g")
const KEY = new RegExp(`^(\\s*(?:-\\s+)?)(${WORD})(?=\\s*:(?:\\s|$))`)
const FLOW_KEY = new RegExp(`([{,]\\s*)(${WORD})(?=\\s*:(?:\\s|$))`, "g")
const BLOCK = /:\s*[|>][-+0-9]*\s*(?:#.*)?$|^\s*-\s*[|>][-+0-9]*\s*(?:#.*)?$/

export async function readYaml(path: string) {
  const file = Bun.file(path)
  if (!(await file.exists())) throw new ConfigError(`cannot read ${path}: no such file`)
  const text = await file.text()
  const data = parse(text, path) ?? {}
  if (!isMapping(data)) throw new ConfigError(`${path}: top level must be a mapping`)
  const ambiguous = differences(data, parse(yaml11Text(text), path), "")
  if (ambiguous.length > 0)
    throw new ConfigError(
      `${path}: ${ambiguous.join(", ")}: write true or false, or quote the value if you mean the text ` +
        "(an unquoted yes, no, on or off means true or false in YAML 1.1 and text in YAML 1.2)",
    )
  return data
}

/** YAML read the way gen-harness's PyYAML read it: an unquoted yes, no, on or off is true or false. Throws when it does not parse. */
export function parseYaml11(text: string): unknown {
  return Bun.YAML.parse(yaml11Text(text))
}

export function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** The text with every unquoted YAML 1.1 boolean written as true or false (a key as "True"/"False", as Python prints it). */
function yaml11Text(text: string) {
  const lines = text.split("\n")
  let blockIndent = -1
  return lines
    .map((line) => {
      const indent = /^\s*/.exec(line)?.[0].length ?? 0
      if (blockIndent >= 0) {
        if (!line.trim() || indent > blockIndent) return line
        blockIndent = -1
      }
      const [code, comment] = splitComment(line)
      if (BLOCK.test(code)) blockIndent = indent
      const converted = code
        .replace(KEY, (_, before: string, word: string) => `${before}"${TRUE11.has(word) ? "True" : "False"}"`)
        .replace(FLOW_KEY, (_, before: string, word: string) => `${before}"${TRUE11.has(word) ? "True" : "False"}"`)
        .replace(VALUE, (_, before: string, word: string) => `${before}${TRUE11.has(word) ? "true" : "false"}`)
      return converted + comment
    })
    .join("\n")
}

/** A line's code and its comment: a # that starts the line or follows whitespace, outside quotes. */
function splitComment(line: string): [string, string] {
  let quote = ""
  for (let index = 0; index < line.length; index++) {
    const char = line.charAt(index)
    if (quote) {
      if (char === quote) quote = ""
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === "#" && (index === 0 || /\s/.test(line.charAt(index - 1)))) return [line.slice(0, index), line.slice(index)]
  }
  return [line, ""]
}

/** Where the YAML 1.2 reading and the YAML 1.1 reading differ: `path: value` for a value, key `path` for a key. */
function differences(plain: unknown, eleven: unknown, where: string): string[] {
  if (Array.isArray(plain) && Array.isArray(eleven)) return plain.flatMap((item, index) => differences(item, eleven[index], `${where}[${index}]`))
  if (isMapping(plain) && isMapping(eleven))
    return Object.entries(plain).flatMap(([key, item]) => {
      const here = where ? `${where}.${key}` : key
      return key in eleven ? differences(item, eleven[key], here) : [`key \`${here}\``]
    })
  return typeof plain === "string" && typeof eleven === "boolean" ? [`\`${where}: ${plain}\``] : []
}

function parse(text: string, path: string): unknown {
  // Bun.YAML.parse throws a SyntaxError; this is the boundary where it becomes the harness's own error.
  try {
    return Bun.YAML.parse(text)
  } catch (error) {
    throw new ConfigError(`invalid YAML in ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
