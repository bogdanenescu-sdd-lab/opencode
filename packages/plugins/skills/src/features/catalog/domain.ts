// Reads a skill's SKILL.md the way Claude Code does. OpenCode reads only `name`, `description` and
// `disable-model-invocation`, so every other field is parsed here and applied by this plugin's features.

export const efforts = ["low", "medium", "high", "xhigh", "max"] as const
export type Effort = (typeof efforts)[number]

/** One skill with every field Claude Code documents. Values that are absent or invalid are left out. */
export interface SkillSpec {
  readonly id: string
  readonly name: string
  /** The SKILL.md file. */
  readonly path: string
  /** The folder holding SKILL.md, for `${SKILL_DIR}` and relative files. */
  readonly directory: string
  readonly description?: string
  readonly whenToUse?: string
  readonly argumentHint?: string
  /** Names for positional arguments, used as `$name`. */
  readonly arguments: ReadonlyArray<string>
  readonly disableModelInvocation: boolean
  readonly userInvocable: boolean
  readonly allowedTools: ReadonlyArray<string>
  readonly disallowedTools: ReadonlyArray<string>
  readonly model?: string
  readonly effort?: Effort
  readonly context?: "fork"
  readonly agent?: string
  readonly background?: boolean
  readonly paths: ReadonlyArray<string>
  readonly shell?: "bash" | "powershell"
  readonly hooks: boolean
  /** The commands in `hooks`, one per event, matcher and command. */
  readonly hookRules: ReadonlyArray<HookRule>
  /** The text after the frontmatter. */
  readonly body: string
  /** The frontmatter keys that were set, valid or not, so a caller can say which ones it does not apply. */
  readonly fields: ReadonlyArray<string>
  /** Problems with the file, such as a value of the wrong type. The skill is still read. */
  readonly issues: ReadonlyArray<string>
}

/** One hook command from a skill's `hooks`, in Claude Code's format. */
export interface HookRule {
  readonly event: string
  /** A regular expression for tool names; absent, empty or `*` matches every tool. */
  readonly matcher?: string
  readonly command: string
  readonly timeoutMs?: number
}

/** Keys Claude Code accepts but does not act on, so neither does this plugin. */
const informational = new Set(["metadata", "license", "compatibility"])

/** Keys Claude Code documents. Any other key is reported as unknown. */
export const knownFields = [
  "name",
  "description",
  "when_to_use",
  "argument-hint",
  "arguments",
  "disable-model-invocation",
  "user-invocable",
  "allowed-tools",
  "disallowed-tools",
  "model",
  "effort",
  "context",
  "agent",
  "background",
  "hooks",
  "paths",
  "shell",
  ...informational,
] as const

/** Fields OpenCode applies by itself, without this plugin. */
export const appliedByOpenCode = ["name", "description", "disable-model-invocation", ...informational]

export function parseSkill(input: { readonly id: string; readonly path: string; readonly text: string }): SkillSpec {
  const split = splitFrontmatter(input.text)
  const data = split.frontmatter === undefined ? { ok: true as const, values: {} } : readYaml(split.frontmatter)
  const values = data.ok ? data.values : {}
  const issues = data.ok ? [] : [data.issue]
  const read = reader(values, issues)
  return {
    id: input.id,
    name: read.string("name") ?? input.id,
    path: input.path,
    directory: parentOf(input.path),
    description: read.string("description"),
    whenToUse: read.string("when_to_use"),
    argumentHint: read.string("argument-hint"),
    arguments: read.list("arguments"),
    disableModelInvocation: read.boolean("disable-model-invocation") ?? false,
    userInvocable: read.boolean("user-invocable") ?? true,
    allowedTools: read.tools("allowed-tools"),
    disallowedTools: read.tools("disallowed-tools"),
    model: read.string("model"),
    effort: read.oneOf("effort", efforts),
    context: read.oneOf("context", ["fork"] as const),
    agent: read.string("agent"),
    background: read.boolean("background"),
    paths: read.list("paths"),
    shell: read.oneOf("shell", ["bash", "powershell"] as const),
    hooks: values.hooks !== undefined,
    hookRules: readHooks(values.hooks, issues),
    body: split.body,
    fields: Object.keys(values),
    issues: [
      ...issues,
      ...Object.keys(values)
        .filter((key) => !(knownFields as ReadonlyArray<string>).includes(key))
        .map((key) => `unknown field "${key}"`),
    ],
  }
}

/** The fields a skill sets that neither OpenCode nor this plugin applies, in the order they appear. */
export function unappliedFields(spec: SkillSpec, applied: ReadonlySet<string>) {
  return spec.fields.filter(
    (field) =>
      (knownFields as ReadonlyArray<string>).includes(field) &&
      !appliedByOpenCode.includes(field) &&
      !applied.has(field),
  )
}

function splitFrontmatter(text: string) {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) return { frontmatter: undefined, body: text }
  return { frontmatter: match[1], body: text.slice(match[0].length) }
}

function readYaml(text: string): { ok: true; values: Record<string, unknown> } | { ok: false; issue: string } {
  try {
    const parsed: unknown = Bun.YAML.parse(text)
    if (parsed === null || parsed === undefined) return { ok: true, values: {} }
    if (typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, issue: "frontmatter is not a map" }
    return { ok: true, values: parsed as Record<string, unknown> }
  } catch (error) {
    return { ok: false, issue: `frontmatter is not valid YAML: ${error instanceof Error ? error.message : error}` }
  }
}

function reader(values: Record<string, unknown>, issues: string[]) {
  const wrong = (key: string, expected: string) => {
    issues.push(`"${key}" should be ${expected}`)
    return undefined
  }
  const string = (key: string) => {
    const value = values[key]
    if (value === undefined || value === null) return undefined
    if (typeof value === "string") return value.trim() === "" ? undefined : value.trim()
    if (typeof value === "number" || typeof value === "boolean") return String(value)
    return wrong(key, "text")
  }
  return {
    string,
    boolean: (key: string) => {
      const value = values[key]
      if (value === undefined || value === null) return undefined
      if (typeof value === "boolean") return value
      if (typeof value === "string" && /^(true|yes|on)$/i.test(value.trim())) return true
      if (typeof value === "string" && /^(false|no|off)$/i.test(value.trim())) return false
      return wrong(key, "true or false")
    },
    /** A YAML list, or one string of space- or comma-separated items. */
    list: (key: string): ReadonlyArray<string> => {
      const value = values[key]
      if (value === undefined || value === null) return []
      if (typeof value === "string") return value.split(/[\s,]+/).filter((item) => item !== "")
      if (Array.isArray(value) && value.every((item) => typeof item === "string"))
        return value.map((item) => item.trim()).filter((item) => item !== "")
      return wrong(key, "a list of text") ?? []
    },
    /** Like `list`, but a rule such as `Bash(git log:*)` keeps its spaces. */
    tools: (key: string): ReadonlyArray<string> => {
      const value = values[key]
      if (value === undefined || value === null) return []
      if (typeof value === "string") return splitTools(value)
      if (Array.isArray(value) && value.every((item) => typeof item === "string"))
        return value.flatMap((item) => splitTools(item))
      return wrong(key, "a list of tools") ?? []
    },
    oneOf: <const T extends string>(key: string, allowed: ReadonlyArray<T>) => {
      const value = string(key)
      if (value === undefined) return undefined
      const found = allowed.find((item) => item === value.toLowerCase())
      return found ?? wrong(key, `one of ${allowed.join(", ")}`)
    },
  }
}

/** Splits on spaces and commas outside parentheses: `Read Bash(git log:*), Grep` is three tools. */
export function splitTools(text: string) {
  const { items, current } = [...text].reduce(
    (state, char) => {
      if (char === "(") return { ...state, depth: state.depth + 1, current: state.current + char }
      if (char === ")") return { ...state, depth: Math.max(0, state.depth - 1), current: state.current + char }
      if (state.depth === 0 && /[\s,]/.test(char))
        return { ...state, items: state.current === "" ? state.items : [...state.items, state.current], current: "" }
      return { ...state, current: state.current + char }
    },
    { items: [] as string[], current: "", depth: 0 },
  )
  return current === "" ? items : [...items, current]
}

function parentOf(path: string) {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"))
  return index <= 0 ? path : path.slice(0, index)
}

/**
 * Claude Code's `hooks`: `{ <Event>: [{ matcher?, hooks: [{ type: "command", command, timeout? }] }] }`, with the
 * timeout in seconds. Entries in another shape are reported and left out.
 */
function readHooks(value: unknown, issues: string[]): ReadonlyArray<HookRule> {
  if (value === undefined || value === null) return []
  const isRecord = (item: unknown): item is Record<string, unknown> =>
    typeof item === "object" && item !== null && !Array.isArray(item)
  if (!isRecord(value)) {
    issues.push('"hooks" should map events to lists of hooks')
    return []
  }
  return Object.entries(value).flatMap(([event, groups]) => {
    if (!Array.isArray(groups)) {
      issues.push(`"hooks.${event}" should be a list`)
      return []
    }
    return groups.flatMap((group) => {
      if (!isRecord(group) || !Array.isArray(group.hooks)) {
        issues.push(`a "hooks.${event}" entry should have a "hooks" list`)
        return []
      }
      const matcher = typeof group.matcher === "string" ? group.matcher : undefined
      return group.hooks.flatMap((hook): HookRule[] => {
        if (
          !isRecord(hook) ||
          hook.type !== "command" ||
          typeof hook.command !== "string" ||
          hook.command.trim() === ""
        ) {
          issues.push(`a "hooks.${event}" hook should be { type: command, command }`)
          return []
        }
        return [
          {
            event,
            ...(matcher === undefined ? {} : { matcher }),
            command: hook.command,
            ...(typeof hook.timeout === "number" && hook.timeout > 0 ? { timeoutMs: hook.timeout * 1000 } : {}),
          },
        ]
      })
    })
  })
}
