// Claude Code's skill `hooks`, for the events OpenCode's plugin hooks can carry. A hook command gets the event as
// JSON on its input. Exit code 0 is success, 2 blocks (its error output goes to the model), anything else is an error
// that doesn't block.
import type { HookRule } from "../catalog/domain.js"

export const supportedEvents = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop"] as const
export type HookEvent = (typeof supportedEvents)[number]

/** The names a matcher can use for an OpenCode tool: Claude Code's, then OpenCode's own. */
const claudeNames: Record<string, ReadonlyArray<string>> = {
  shell: ["Bash"],
  read: ["Read"],
  write: ["Write"],
  edit: ["Edit", "MultiEdit"],
  patch: ["Edit", "MultiEdit"],
  grep: ["Grep"],
  glob: ["Glob"],
  webfetch: ["WebFetch"],
  websearch: ["WebSearch"],
  subagent: ["Task", "Agent"],
  skill: ["Skill"],
  todo: ["TodoWrite"],
  question: ["AskUserQuestion"],
}

/** Whether a rule's matcher covers a tool. No matcher, an empty one or `*` covers every tool. */
export function matchesTool(rule: HookRule, tool: string) {
  if (rule.matcher === undefined || rule.matcher.trim() === "" || rule.matcher === "*") return true
  try {
    const pattern = new RegExp(`^(?:${rule.matcher})$`)
    return [...(claudeNames[tool] ?? []), tool].some((name) => pattern.test(name))
  } catch {
    return false
  }
}

/** The JSON a hook command gets on its input, with Claude Code's field names. */
export function hookInput(input: {
  readonly event: HookEvent
  readonly sessionID: string
  readonly cwd: string
  readonly tool?: string
  readonly toolInput?: unknown
  readonly toolResponse?: unknown
  readonly prompt?: string
}) {
  return JSON.stringify({
    session_id: input.sessionID,
    cwd: input.cwd,
    hook_event_name: input.event,
    ...(input.tool === undefined
      ? {}
      : { tool_name: claudeNames[input.tool]?.[0] ?? input.tool, tool_input: input.toolInput }),
    ...(input.toolResponse === undefined ? {} : { tool_response: input.toolResponse }),
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
  })
}

export type Outcome = "ok" | "block" | "error"

export const outcomeOf = (exitCode: number): Outcome => (exitCode === 0 ? "ok" : exitCode === 2 ? "block" : "error")
