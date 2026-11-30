import { Tool } from "@opencode/plugin/effect"
import { Effect, Schema } from "effect"
import { approvalQuestion } from "./domain.js"

/** Port: asks the user to approve a plan and returns their answer. */
export interface Approval {
  readonly ask: (plan: string) => Effect.Effect<ReadonlyArray<string>, Tool.Error>
}

const QuestionOutput = Schema.Struct({ answers: Schema.Array(Schema.Array(Schema.String)) })

/**
 * Adapter: asks through the built-in `question` tool, so the prompt looks like every other question and goes through
 * the same permission rules. A dismissed question ends the step, as it does for the model's own questions.
 */
export function questionApproval(calls: Tool.Calls): Approval {
  return {
    ask: (plan) =>
      calls.call("question", approvalQuestion(plan)).pipe(
        Effect.flatMap((result) => Schema.decodeUnknownEffect(QuestionOutput)(result.output)),
        Effect.map((output) => output.answers[0] ?? []),
        Effect.mapError((error) =>
          error instanceof Tool.Error ? error : new Tool.Error({ message: "Unable to ask for plan approval", error }),
        ),
      ),
  }
}
