import path from "node:path"
import { Option, Schema } from "effect"

// Server entries use the same shape as OpenCode's own `lsp` config, so a server can be copied between the two.
const Server = Schema.Struct({
  command: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
  extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  disabled: Schema.optionalKey(Schema.Boolean),
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  initialization: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
})
const Disabled = Schema.Struct({ disabled: Schema.Literal(true) })

const Options = Schema.Struct({
  servers: Schema.optionalKey(Schema.Record(Schema.String, Schema.Union([Disabled, Server]))),
  waitMs: Schema.optionalKey(Schema.Number),
  maxErrors: Schema.optionalKey(Schema.Number),
})

export interface ServerSettings {
  readonly name: string
  readonly command: ReadonlyArray<string>
  readonly extensions: ReadonlyArray<string>
  readonly env?: Readonly<Record<string, string>>
  readonly initialization?: Readonly<Record<string, unknown>>
}

export interface Settings {
  readonly servers: ReadonlyArray<ServerSettings>
  /** How long to wait for a server to report diagnostics for a changed file. */
  readonly waitMs: number
  /** Most errors added to an edit's result. Small, because local models have small contexts. */
  readonly maxErrors: number
}

const defaultServers: Record<string, ServerSettings> = {
  typescript: {
    name: "typescript",
    command: ["typescript-language-server", "--stdio"],
    extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"],
  },
  python: {
    name: "python",
    command: ["pyright-langserver", "--stdio"],
    extensions: [".py", ".pyi"],
  },
}

export const defaults: Settings = { servers: Object.values(defaultServers), waitMs: 3_000, maxErrors: 10 }

/** Plugin options are untyped user input, so they are validated here once. Invalid options fall back to defaults. */
export function readSettings(options: unknown): { readonly settings: Settings; readonly warning?: string } {
  const decoded = Schema.decodeUnknownOption(Options)(options ?? {})
  if (Option.isNone(decoded)) return { settings: defaults, warning: "Ignoring invalid lsp plugin options" }
  const configured = decoded.value.servers ?? {}
  const names = [...new Set([...Object.keys(defaultServers), ...Object.keys(configured)])]
  return {
    settings: {
      servers: names.flatMap((name) => {
        const entry = configured[name]
        if (entry === undefined) return [defaultServers[name]]
        if (entry.disabled === true || !("command" in entry)) return []
        return [
          {
            name,
            command: entry.command,
            extensions: entry.extensions ?? defaultServers[name]?.extensions ?? [],
            ...(entry.env === undefined ? {} : { env: entry.env }),
            ...(entry.initialization === undefined ? {} : { initialization: entry.initialization }),
          },
        ]
      }),
      waitMs: decoded.value.waitMs ?? defaults.waitMs,
      maxErrors: decoded.value.maxErrors ?? defaults.maxErrors,
    },
  }
}

export function serverFor(settings: Settings, file: string) {
  const extension = path.extname(file).toLowerCase()
  return settings.servers.find((server) => server.extensions.includes(extension))
}

const languages: Record<string, string> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescriptreact",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascriptreact",
  ".py": "python",
  ".pyi": "python",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".hpp": "cpp",
  ".cs": "csharp",
  ".rb": "ruby",
  ".php": "php",
  ".swift": "swift",
  ".kt": "kotlin",
  ".lua": "lua",
}

/** The LSP language identifier for a file. Unknown extensions use the extension itself, which most servers accept. */
export function languageID(file: string) {
  const extension = path.extname(file).toLowerCase()
  return languages[extension] ?? extension.slice(1)
}

/** Only files inside the project are checked: each server is started for the project directory. */
export function insideRoot(root: string, file: string) {
  const relative = path.relative(root, file)
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}
