import type { Plugin } from "@opencode/plugin/effect"
import { Effect, Schema } from "effect"
import type { PlanSession } from "../../shared/plan-session.js"
import { enterPlanTool } from "../../shared/plan-state.js"
import { enterPlan } from "./use-case.js"

const description = `Switch to Plan mode before a non-trivial change, so you can explore and agree on an approach before editing.

Use it when the task is large, touches several files, or has more than one reasonable approach. In Plan mode you can read and search but not edit. When the plan is ready, call exit_plan with it; the user approves it there.`

const Input = Schema.Struct({
  reason: Schema.optionalKey(Schema.String).annotate({ description: "Why this task needs a plan, in one sentence" }),
})

export function registerEnterPlan(tool: Plugin.Context["tool"], session: PlanSession) {
  return tool.transform((editor) =>
    editor.add({
      name: enterPlanTool,
      description,
      input: Input,
      // A mode switch belongs on the native tool list, not inside a Code Mode program.
      options: { codemode: false },
      execute: (_input, context) =>
        enterPlan(session, { sessionID: context.sessionID, agent: context.agent }).pipe(
          Effect.map((content) => ({ content })),
        ),
    }),
  )
}
