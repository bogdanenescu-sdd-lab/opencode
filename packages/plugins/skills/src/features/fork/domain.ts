// Runs a skill with `context: fork` the way Claude Code does: as a subagent with its own conversation, whose answer
// comes back to the session that ran it.

/** Claude Code's agent names that differ from OpenCode's. */
const agents: Record<string, string> = {
  "general-purpose": "general",
  general: "general",
  explore: "explore",
  plan: "plan",
  build: "build",
}

/** The OpenCode agent for a skill's `agent` field. Claude Code's default, `general-purpose`, is OpenCode's `general`. */
export function agentFor(name: string | undefined) {
  if (name === undefined) return "general"
  return agents[name.toLowerCase()] ?? name
}

/**
 * The model a skill asks for, as `provider/model` or `provider/model#variant`, or undefined to use the session's own.
 * Claude Code's aliases such as `sonnet` name no provider, so they also mean the session's model; `parse` throws for
 * those.
 */
export function modelFor<Ref>(model: string | undefined, parse: (text: string) => Ref): Ref | undefined {
  if (model === undefined || model === "inherit" || !model.includes("/")) return undefined
  try {
    return parse(model)
  } catch {
    return undefined
  }
}

type Message = { readonly type: string; readonly content?: unknown }

/** The text of the last answer in a conversation, or undefined when there is none. */
export function lastAnswer(messages: ReadonlyArray<Message>) {
  const answer = messages.findLast((message) => message.type === "assistant")
  if (answer === undefined || !Array.isArray(answer.content)) return undefined
  const text = answer.content
    .flatMap((part: { type?: unknown; text?: unknown }) =>
      part.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n")
    .trim()
  return text === "" ? undefined : text
}

/** What the session that ran the skill is told when the subagent is done. */
export function forkReport(input: {
  readonly id: string
  readonly answer: string | undefined
  readonly failed?: string
}) {
  if (input.failed !== undefined) return `The "${input.id}" skill, run as a subagent, failed: ${input.failed}`
  if (input.answer === undefined) return `The "${input.id}" skill, run as a subagent, finished without an answer.`
  return `Result of the "${input.id}" skill, run as a subagent:\n\n${input.answer}`
}
