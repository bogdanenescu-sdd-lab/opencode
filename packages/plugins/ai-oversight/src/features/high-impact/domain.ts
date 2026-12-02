import type { HighImpactRule } from "../../shared/settings.js"

export type Effect = "allow" | "ask" | "deny"

/** A permission request as OpenCode evaluates it. */
export interface Request {
  readonly action: string
  readonly resources: ReadonlyArray<string>
  /** The message the requesting tool call belongs to. */
  readonly messageID?: string
  /** Whether approving it lets an automation do this later without a person, as when one is created. */
  readonly forAutomation?: boolean
  readonly effect: Effect
}

/**
 * What a request becomes. A high-impact request needs a person every time: one OpenCode would allow, also after
 * "Always", is asked instead, and one nobody can answer is refused, as is one that would let an automation do it
 * later. It only ever tightens: a denied request stays denied, and a request no rule matches is left alone.
 */
export function decide(request: Request, rules: readonly HighImpactRule[]) {
  if (request.effect === "deny") return undefined
  const matched = request.resources.find((resource) =>
    rules.some(
      (rule) =>
        rule.action === request.action &&
        (matches(resource, rule.resource) || (request.action === "shell" && matches(command(resource), rule.resource))),
    ),
  )
  if (matched === undefined) return undefined
  // OpenCode asks once when an automation is created, then its runs reuse that approval without asking again.
  if (request.forAutomation === true)
    return {
      effect: "deny" as const,
      message: `Your organisation requires a person to approve ${request.action} ${matched} each time, so an automation can't be given it`,
    }
  if (unattended(request.messageID))
    return {
      effect: "deny" as const,
      message: `Your organisation requires a person to approve ${request.action} ${matched} each time, and an automation runs without one`,
    }
  return {
    effect: "ask" as const,
    message: `Your organisation requires a person to approve this each time: ${request.action} ${matched}`,
  }
}

/**
 * Whether the call runs in an automation's code. OpenCode settles such a call's requests itself with the grants given
 * when the automation was created, so asking would not reach a person. Its calls belong to a message OpenCode names
 * after the automation (`msg_<automation ID>_<run>`), and automation IDs start with `aut_`.
 */
function unattended(messageID: string | undefined) {
  return messageID?.startsWith("msg_aut_") === true
}

/** A shell command without the variable assignments before it, so `CI=1 git push` is matched as `git push`. */
function command(resource: string) {
  return resource.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S*)\s+)+/, "")
}

/**
 * OpenCode's permission pattern syntax: `*` matches anything, `?` one character, and a trailing ` *` also matches
 * nothing, so `git push *` matches `git push` too. A request for every resource (`*`), such as one made when an
 * automation is created, is matched only by a rule for every resource.
 */
export function matches(resource: string, pattern: string) {
  if (resource === "*") return pattern === "*"
  const escaped = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  const expression = escaped.endsWith(" .*") ? `${escaped.slice(0, -3)}( .*)?` : escaped
  return new RegExp(`^${expression}$`, process.platform === "win32" ? "si" : "s").test(resource.replaceAll("\\", "/"))
}
