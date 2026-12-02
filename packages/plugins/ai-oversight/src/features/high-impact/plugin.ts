import type { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import type { HighImpactRule } from "../../shared/settings.js"
import { decide } from "./domain.js"

/** Has a person approve each high-impact action (EU AI Act Article 14), and refuses it where nobody can. */
export const overseeHighImpact = Effect.fn("AiOversight.highImpact")(function* (
  ctx: Plugin.Context,
  rules: readonly HighImpactRule[],
) {
  yield* ctx.permission.hook("evaluate", (event) =>
    Effect.sync(() => {
      const decision = decide(
        {
          action: event.action,
          resources: event.resources,
          messageID: event.source?.messageID,
          // OpenCode marks the approval it asks for when an automation is created.
          forAutomation: event.metadata?.unattended === true,
          effect: event.effect,
        },
        rules,
      )
      if (decision === undefined) return
      event.effect = decision.effect
      event.message = decision.message
    }),
  )
})
