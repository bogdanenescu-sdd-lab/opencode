import { Effect } from "effect"
import type { SkillSpec } from "../catalog/domain.js"
import { parseToolRules } from "../tool-limits/domain.js"
import { agentFor, forkReport, lastAnswer, modelFor } from "./domain.js"

/** Skill fields this feature applies. `model` only applies to skills that run as a subagent. */
export const appliedFields = ["context", "agent", "background", "model"] as const

export interface ForkPorts<SessionID extends string, Ref, Place> {
  /** The model and location of the session that ran the skill. */
  readonly parentOf: (
    sessionID: SessionID,
  ) => Effect.Effect<{ readonly model?: Ref; readonly location: Place }, unknown>
  readonly parseModel: (text: string) => Ref
  /**
   * Creates the subagent's session. With `parentID`, OpenCode sends the subagent's last reply to the parent when it
   * finishes and wakes it; without, it is a separate session at `location`.
   */
  readonly create: (input: {
    readonly parentID?: SessionID
    readonly location: Place
    readonly title: string
    readonly agent: string
    readonly model?: Ref
    readonly permissions: ReadonlyArray<{ readonly action: string; readonly resource: string; readonly effect: "deny" }>
  }) => Effect.Effect<SessionID, unknown>
  /** Applies the skill's `allowed-tools` in the subagent's session. */
  readonly activate: (sessionID: SessionID, skillID: string) => void
  readonly prompt: (sessionID: SessionID, text: string) => Effect.Effect<void, unknown>
  readonly wait: (sessionID: SessionID) => Effect.Effect<void, unknown>
  readonly messages: (
    sessionID: SessionID,
  ) => Effect.Effect<ReadonlyArray<{ readonly type: string; readonly content?: unknown }>, unknown>
}

/**
 * - `started`: the subagent runs in the background, as a child of the session; OpenCode delivers its answer.
 * - `finished`: the subagent ran to the end (`background: false`); `text` is its answer, for the caller to deliver.
 */
export type ForkOutcome = { readonly kind: "started" | "finished"; readonly text: string }

/**
 * Runs a skill in a new session that starts with only the skill's text, uses the skill's model or else the parent's,
 * and is denied what the skill's `disallowed-tools` name. It never fails: a failure becomes the text that says so.
 */
export function createForkRunner<SessionID extends string, Ref, Place>(ports: ForkPorts<SessionID, Ref, Place>) {
  return (input: { readonly parentID: SessionID; readonly skill: SkillSpec; readonly text: string }) =>
    Effect.gen(function* () {
      const parent = yield* ports.parentOf(input.parentID)
      const model = modelFor(input.skill.model, ports.parseModel) ?? parent.model
      const background = input.skill.background !== false
      const child = yield* ports.create({
        // A child of the session reports back by itself. One that is waited for doesn't, so its answer isn't given
        // twice.
        ...(background ? { parentID: input.parentID } : {}),
        location: parent.location,
        title: `/${input.skill.id}`,
        agent: agentFor(input.skill.agent),
        ...(model === undefined ? {} : { model }),
        permissions: input.skill.disallowedTools.flatMap(parseToolRules).map((rule) => ({
          action: rule.action,
          resource: rule.pattern ?? "*",
          effect: "deny" as const,
        })),
      })
      ports.activate(child, input.skill.id)
      yield* ports.prompt(child, input.text)
      if (background)
        return {
          kind: "started",
          text: `The "${input.skill.id}" skill is running as a subagent. Its result will arrive when it finishes.`,
        } satisfies ForkOutcome
      yield* ports.wait(child)
      const answer = lastAnswer(yield* ports.messages(child))
      return { kind: "finished", text: forkReport({ id: input.skill.id, answer }) } satisfies ForkOutcome
    }).pipe(
      Effect.catch((error) =>
        Effect.succeed<ForkOutcome>({
          kind: "finished",
          text: forkReport({
            id: input.skill.id,
            answer: undefined,
            failed: error instanceof Error ? error.message : String(error),
          }),
        }),
      ),
    )
}
