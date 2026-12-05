// Reads the harness's own YAML files (engine defaults, profiles, project files) with Bun's YAML 1.2 parser.
//
// gen-harness read them with PyYAML, which follows YAML 1.1: there an unquoted yes, no, on or off is true or false,
// while YAML 1.2 reads it as text. So that no setting silently changes meaning between the two engines, such a value
// is refused and the message says which setting holds it. A quoted 'yes' is the text and is accepted.

export class ConfigError extends Error {}

const YAML11_BOOLEANS = new Set(["yes", "Yes", "YES", "no", "No", "NO", "on", "On", "ON", "off", "Off", "OFF"])

export async function readYaml(path: string) {
  const file = Bun.file(path)
  if (!(await file.exists())) throw new ConfigError(`cannot read ${path}: no such file`)
  const text = await file.text()
  const data = parse(text, path) ?? {}
  if (!isMapping(data)) throw new ConfigError(`${path}: top level must be a mapping`)
  const ambiguous = yaml11Booleans(data, text, "")
  if (ambiguous.length > 0)
    throw new ConfigError(
      `${path}: ${ambiguous.join(", ")}: write true or false, or quote the value if you mean the text ` +
        "(an unquoted yes, no, on or off means true or false in YAML 1.1 and text in YAML 1.2)",
    )
  return data
}

export function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parse(text: string, path: string): unknown {
  // Bun.YAML.parse throws a SyntaxError; this is the boundary where it becomes the harness's own error.
  try {
    return Bun.YAML.parse(text)
  } catch (error) {
    throw new ConfigError(`invalid YAML in ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function yaml11Booleans(value: unknown, text: string, where: string): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => yaml11Booleans(item, text, `${where}[${index}]`))
  if (isMapping(value))
    return Object.entries(value).flatMap(([key, item]) => {
      const here = where ? `${where}.${key}` : key
      return [...(unquoted(key, text) ? [`key \`${here}\``] : []), ...yaml11Booleans(item, text, here)]
    })
  return typeof value === "string" && unquoted(value, text) ? [`\`${where}: ${value}\``] : []
}

function unquoted(value: string, text: string) {
  return YAML11_BOOLEANS.has(value) && !text.includes(`'${value}'`) && !text.includes(`"${value}"`)
}
