// Fills a skill's placeholders with the arguments typed after `/skill-name`, the way Claude Code does.

export interface ArgumentContext {
  /** Everything typed after the command name. */
  readonly raw: string
  /** Names from the skill's `arguments` field, matched to the arguments by position. */
  readonly names: ReadonlyArray<string>
  readonly skillDirectory: string
  readonly projectDirectory: string
  readonly sessionID: string
}

/**
 * Replaces `$ARGUMENTS`, `$ARGUMENTS[N]`, `$N` (from 0), `$name` for each named argument, and the `${...}` variables.
 * `\$` keeps a literal dollar sign. Any other `$word`, such as a shell variable in an example, is left alone. When the
 * skill has no argument placeholder and arguments were given, they are appended as `ARGUMENTS: ...` so they are
 * never lost.
 */
export function expandArguments(body: string, context: ArgumentContext) {
  const values = splitArguments(context.raw)
  const named = new Map(context.names.map((name, index) => [name, values[index] ?? ""]))
  const variables: Record<string, string> = {
    CLAUDE_SKILL_DIR: context.skillDirectory,
    SKILL_DIR: context.skillDirectory,
    CLAUDE_PROJECT_DIR: context.projectDirectory,
    PROJECT_DIR: context.projectDirectory,
    CLAUDE_SESSION_ID: context.sessionID,
    SESSION_ID: context.sessionID,
  }
  const used = { argument: false }
  const pattern = /\\\$|\$\{([A-Z_]+)\}|\$ARGUMENTS\[(\d+)\]|\$ARGUMENTS\b|\$(\d+)|\$([A-Za-z_][A-Za-z0-9_]*)/g
  const expanded = body.replace(
    pattern,
    (match, variable?: string, indexed?: string, numbered?: string, name?: string) => {
      if (match === "\\$") return "$"
      if (variable !== undefined) return variables[variable] ?? match
      if (indexed !== undefined || numbered !== undefined) {
        used.argument = true
        return values[Number(indexed ?? numbered)] ?? ""
      }
      if (match === "$ARGUMENTS") {
        used.argument = true
        return context.raw
      }
      if (name !== undefined && named.has(name)) {
        used.argument = true
        return named.get(name) ?? ""
      }
      return match
    },
  )
  if (used.argument || context.raw.trim() === "") return expanded
  return `${expanded.trimEnd()}\n\nARGUMENTS: ${context.raw.trim()}\n`
}

/** Splits like a shell: spaces separate, quotes group, and a backslash escapes the next character. */
export function splitArguments(raw: string) {
  const state = {
    items: [] as string[],
    current: "",
    quote: undefined as string | undefined,
    started: false,
    escape: false,
  }
  for (const char of raw) {
    if (state.escape) {
      state.current += char
      state.escape = false
      continue
    }
    if (char === "\\" && state.quote !== "'") {
      state.escape = true
      state.started = true
      continue
    }
    if (state.quote !== undefined) {
      if (char === state.quote) state.quote = undefined
      else state.current += char
      continue
    }
    if (char === '"' || char === "'") {
      state.quote = char
      state.started = true
      continue
    }
    if (/\s/.test(char)) {
      if (state.started) state.items.push(state.current)
      state.current = ""
      state.started = false
      continue
    }
    state.current += char
    state.started = true
  }
  if (state.started) state.items.push(state.current)
  return state.items
}

/** The prompt sent for `/skill-name args`: what the user typed, then the skill's instructions with arguments filled in. */
export function commandPrompt(input: {
  readonly id: string
  readonly name: string
  readonly raw: string
  readonly body: string
  readonly directory: string
}) {
  const typed = `/${input.id}${input.raw.trim() === "" ? "" : ` ${input.raw.trim()}`}`
  return [
    typed,
    "",
    `<skill_content name="${input.name}">`,
    `# Skill: ${input.name}`,
    "",
    input.body.trim(),
    "",
    `Base directory for this skill: ${input.directory}`,
    "Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.",
    "</skill_content>",
  ].join("\n")
}

/** The command's description: the argument hint, then the skill's description. */
export function commandDescription(input: { readonly description?: string; readonly argumentHint?: string }) {
  const parts = [input.argumentHint, input.description].filter((part): part is string => part !== undefined)
  return parts.length === 0 ? undefined : parts.join(" ")
}
