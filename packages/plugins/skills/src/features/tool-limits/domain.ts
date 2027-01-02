// Reads a skill's `allowed-tools` and `disallowed-tools` rules, written with Claude Code's tool names, as rules on
// OpenCode's permission actions: `Bash(git log:*)` becomes action `shell` with resource `git log *`.

/** Claude Code's tool names, and the OpenCode permission action each one is checked under. */
const actions: Record<string, string> = {
  read: "read",
  write: "edit",
  edit: "edit",
  multiedit: "edit",
  notebookedit: "edit",
  bash: "shell",
  shell: "shell",
  grep: "grep",
  glob: "glob",
  webfetch: "webfetch",
  websearch: "websearch",
  task: "subagent",
  agent: "subagent",
  subagent: "subagent",
  skill: "skill",
  todowrite: "todo",
  todo: "todo",
  askuserquestion: "question",
  question: "question",
}

/**
 * OpenCode's tool names, by the action they ask permission for. `webfetch` has none: since OpenCode 2.7 a fetch is
 * `fetch()` inside Code Mode's `execute` tool, which does far more than fetch, so a fetch is denied by its permission
 * check instead of by hiding a tool.
 */
const toolsByAction: Record<string, ReadonlyArray<string>> = {
  read: ["read"],
  edit: ["write", "edit", "patch"],
  shell: ["shell"],
  grep: ["grep"],
  glob: ["glob"],
  websearch: ["websearch"],
  subagent: ["subagent"],
  skill: ["skill"],
  todo: ["todo"],
  question: ["question"],
}

export interface ToolRule {
  readonly action: string
  /** A wildcard pattern for the resource, such as a command or a path. Absent means every resource. */
  readonly pattern?: string
  /** As the skill wrote it. */
  readonly source: string
}

/** Reads one rule. A name that is neither Claude Code's nor OpenCode's is kept, lower-cased, as an action name. */
export function parseToolRule(text: string): ToolRule {
  const match = /^([A-Za-z_][\w-]*)\s*(?:\((.*)\))?$/.exec(text.trim())
  if (!match) return { action: text.trim().toLowerCase(), source: text }
  const action = actions[match[1].toLowerCase()] ?? match[1].toLowerCase()
  const inner = match[2]?.trim()
  if (inner === undefined || inner === "" || inner === "*") return { action, source: text }
  // Claude Code's `git log:*` means a command starting with `git log`.
  const pattern = inner.replace(/:\*$/, " *").replaceAll("**", "*")
  return { action, pattern, source: text }
}

/**
 * Reads one rule as the rules it stands for. Claude Code's `WebFetch(domain:example.com)` covers every URL on that host:
 * OpenCode checks a fetch against the URL as written, so it becomes the host's origins and everything under them, the
 * same patterns OpenCode saves when a fetch is approved for a site.
 */
export function parseToolRules(text: string): ReadonlyArray<ToolRule> {
  const rule = parseToolRule(text)
  const host = rule.action === "webfetch" ? /^domain:([^/\\?#@\s*:]+)$/i.exec(rule.pattern ?? "")?.[1] : undefined
  if (host === undefined) return [rule]
  return ["https", "http"].flatMap((scheme) =>
    [`${scheme}://${host}`, `${scheme}://${host}/*`].map((pattern) => ({ ...rule, pattern })),
  )
}

/** Whether a rule's name is one this plugin knows how to map. Unknown names are reported, not guessed at. */
export function isKnownTool(text: string) {
  const name = /^([A-Za-z_][\w-]*)/.exec(text.trim())?.[1]?.toLowerCase()
  return name !== undefined && name in actions
}

/**
 * Whether a rule covers an action on a resource. Patterns use OpenCode's wildcards: `*` is any text, and a trailing
 * ` *` also matches nothing, so `git *` covers `git`. A relative path pattern also matches inside any folder, since
 * OpenCode may report a file as an absolute path; a URL pattern doesn't, or `https://host/*` would also match
 * `https://elsewhere/https://host/`.
 */
export function covers(rule: ToolRule, action: string, resource: string) {
  if (rule.action !== action) return false
  if (rule.pattern === undefined) return true
  if (wildcard(resource, rule.pattern)) return true
  if (rule.pattern.startsWith("/") || rule.pattern.startsWith("*") || rule.pattern.includes("://")) return false
  return wildcard(resource, `*/${rule.pattern}`)
}

/** OpenCode's tool names a set of rules covers entirely, so they can be taken out of the model's tools. */
export function toolsCoveredEntirely(rules: ReadonlyArray<ToolRule>) {
  return rules.filter((rule) => rule.pattern === undefined).flatMap((rule) => toolsByAction[rule.action] ?? [])
}

// The same matching as OpenCode's `Wildcard.match` (packages/core/src/util/wildcard.ts).
function wildcard(input: string, pattern: string) {
  const escaped = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  const anchored = escaped.endsWith(" .*") ? `${escaped.slice(0, -3)}( .*)?` : escaped
  return new RegExp(`^${anchored}$`, process.platform === "win32" ? "si" : "s").test(input.replaceAll("\\", "/"))
}
