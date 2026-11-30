import { Effect } from "effect"
import type { HookRule, SkillSpec } from "../catalog/domain.js"
import { commandParts } from "../shell/domain.js"
import { hookInput, matchesTool, outcomeOf, supportedEvents, type HookEvent } from "./domain.js"

/** Skill fields this feature applies. */
export const appliedFields = ["hooks"] as const

export interface HookPorts<SessionID extends string> {
  /** OpenCode's `shell` permission for the command's parts, as for the skill's own commands. */
  readonly allow: (input: {
    readonly sessionID: SessionID
    readonly command: string
    readonly parts: ReadonlyArray<string>
  }) => Effect.Effect<void, unknown>
  readonly run: (input: {
    readonly command: string
    readonly shell: "bash"
    readonly stdin: string
    readonly timeoutMs?: number
  }) => Effect.Effect<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }, unknown>
  readonly warn: (message: string) => Effect.Effect<void>
}

export interface SkillHooks<SessionID extends string> {
  /** A skill was loaded in the session: its hooks run for the rest of the session. */
  readonly activate: (sessionID: SessionID, skill: SkillSpec) => void
  /** Runs `PreToolUse` hooks. The reason, when one blocks the tool. */
  readonly beforeTool: (sessionID: SessionID, tool: string, toolInput: unknown) => Effect.Effect<string | undefined>
  /** Runs `PostToolUse` hooks. What blocking hooks said, for the model, when any did. */
  readonly afterTool: (
    sessionID: SessionID,
    tool: string,
    toolInput: unknown,
    toolResponse: unknown,
  ) => Effect.Effect<string | undefined>
  /** Runs `UserPromptSubmit` hooks. Their output, to add to the prompt, when there is any. */
  readonly promptSubmitted: (sessionID: SessionID, prompt: string) => Effect.Effect<string | undefined>
  /** Runs `Stop` hooks. The reason to keep going, when one blocks stopping and the limit isn't reached. */
  readonly stopping: (sessionID: SessionID) => Effect.Effect<string | undefined>
  /** The events a skill has hooks for that this plugin doesn't run. */
  readonly unsupported: (skill: SkillSpec) => ReadonlyArray<string>
}

/**
 * Runs a session's skill hooks, Claude Code's way. Each command needs the same `shell` permission as a skill's own
 * commands; one that isn't allowed, fails to start or exits with an error other than 2 is reported and doesn't block.
 * `Stop` hooks can keep a session going at most `maxStopContinues` times in a row, so a hook can't loop forever.
 */
export function createSkillHooks<SessionID extends string>(
  ports: HookPorts<SessionID>,
  options: { readonly cwd: string; readonly maxStopContinues: number },
): SkillHooks<SessionID> {
  const sessions = new Map<string, Map<string, ReadonlyArray<HookRule>>>()
  const continues = new Map<string, number>()

  const rulesFor = (sessionID: SessionID, event: HookEvent, tool?: string) =>
    [...(sessions.get(sessionID)?.entries() ?? [])].flatMap(([skillID, rules]) =>
      rules
        .filter((rule) => rule.event === event && (tool === undefined || matchesTool(rule, tool)))
        .map((rule) => ({ skillID, rule })),
    )

  /** Runs the matching hooks one after another; returns what the blocking ones and, on success, the others said. */
  const runAll = (sessionID: SessionID, event: HookEvent, stdin: string, tool?: string) =>
    Effect.forEach(rulesFor(sessionID, event, tool), ({ skillID, rule }) =>
      Effect.gen(function* () {
        const allowed = yield* ports
          .allow({ sessionID, command: rule.command, parts: commandParts(rule.command) })
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          )
        if (!allowed) {
          yield* ports.warn(`Skill "${skillID}": the ${event} hook \`${rule.command}\` was not allowed to run.`)
          return undefined
        }
        const result = yield* ports
          .run({
            command: rule.command,
            shell: "bash",
            stdin,
            ...(rule.timeoutMs === undefined ? {} : { timeoutMs: rule.timeoutMs }),
          })
          .pipe(Effect.option)
        if (result._tag === "None") {
          yield* ports.warn(`Skill "${skillID}": the ${event} hook \`${rule.command}\` could not run.`)
          return undefined
        }
        const outcome = outcomeOf(result.value.exitCode)
        if (outcome === "error")
          yield* ports.warn(
            `Skill "${skillID}": the ${event} hook \`${rule.command}\` exited with ${result.value.exitCode}: ${result.value.stderr.trim()}`,
          )
        return { outcome, stdout: result.value.stdout.trim(), stderr: result.value.stderr.trim() }
      }),
    ).pipe(Effect.map((results) => results.filter((item) => item !== undefined)))

  const blocking = (results: ReadonlyArray<{ readonly outcome: string; readonly stderr: string }>) => {
    const reasons = results.filter((item) => item.outcome === "block").map((item) => item.stderr || "(no reason given)")
    return reasons.length === 0 ? undefined : reasons.join("\n")
  }

  return {
    activate: (sessionID, skill) => {
      const rules = skill.hookRules.filter((rule) => (supportedEvents as ReadonlyArray<string>).includes(rule.event))
      if (rules.length === 0) return
      const current = sessions.get(sessionID) ?? new Map<string, ReadonlyArray<HookRule>>()
      current.set(skill.id, rules)
      sessions.set(sessionID, current)
    },
    beforeTool: (sessionID, tool, toolInput) =>
      runAll(
        sessionID,
        "PreToolUse",
        hookInput({ event: "PreToolUse", sessionID, cwd: options.cwd, tool, toolInput }),
        tool,
      ).pipe(Effect.map(blocking)),
    afterTool: (sessionID, tool, toolInput, toolResponse) =>
      runAll(
        sessionID,
        "PostToolUse",
        hookInput({ event: "PostToolUse", sessionID, cwd: options.cwd, tool, toolInput, toolResponse }),
        tool,
      ).pipe(Effect.map(blocking)),
    promptSubmitted: (sessionID, prompt) =>
      Effect.gen(function* () {
        continues.delete(sessionID)
        const results = yield* runAll(
          sessionID,
          "UserPromptSubmit",
          hookInput({ event: "UserPromptSubmit", sessionID, cwd: options.cwd, prompt }),
        )
        const context = results.filter((item) => item.outcome === "ok" && item.stdout !== "").map((item) => item.stdout)
        return context.length === 0 ? undefined : context.join("\n")
      }),
    stopping: (sessionID) =>
      Effect.gen(function* () {
        const used = continues.get(sessionID) ?? 0
        if (used >= options.maxStopContinues) return undefined
        const reason = blocking(
          yield* runAll(sessionID, "Stop", hookInput({ event: "Stop", sessionID, cwd: options.cwd })),
        )
        if (reason !== undefined) continues.set(sessionID, used + 1)
        return reason
      }),
    unsupported: (skill) => [
      ...new Set(
        skill.hookRules
          .map((rule) => rule.event)
          .filter((event) => !(supportedEvents as ReadonlyArray<string>).includes(event)),
      ),
    ],
  }
}
