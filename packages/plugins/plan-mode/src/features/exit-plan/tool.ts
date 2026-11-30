import type { Plugin } from "@opencode/plugin/effect"
import { Effect, Schema } from "effect"
import type { PlanSession } from "../../shared/plan-session.js"
import { exitPlanTool } from "../../shared/plan-state.js"
import { questionApproval } from "./approval.js"
import { exitPlan } from "./use-case.js"

const description = `Present your finished plan to the user for approval and leave Plan mode.

Call it once the plan is complete: the steps, the files to change, and how you will verify the result. If the user approves, you switch back to the agent you came from and can implement it. If they don't, you stay in Plan mode and get their feedback.`

const Input = Schema.Struct({
  plan: Schema.String.annotate({ description: "The complete plan, in Markdown" }),
})

export function registerExitPlan(tool: Plugin.Context["tool"], session: PlanSession) {
  return tool.transform((editor) =>
    editor.add({
      name: exitPlanTool,
      description,
      input: Input,
      options: { codemode: false },
      execute: (input, context) =>
        exitPlan(
          { session, approval: questionApproval(context.tool) },
          { sessionID: context.sessionID, agent: context.agent, plan: input.plan },
        ).pipe(Effect.map((content) => ({ content }))),
    }),
  )
}
