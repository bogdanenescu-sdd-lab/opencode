import type { Plugin } from "@opencode/plugin/effect"
import { visibilityRule } from "./domain.js"

/**
 * Adds the rule to every agent known when the transform runs, including user-defined ones. The tools also check the
 * calling agent themselves, so an agent added later only sees an extra tool that answers with a short refusal.
 */
export function registerToolVisibility(agent: Plugin.Context["agent"]) {
  return agent.transform((editor) => editor.list().forEach((item) => item.permissions.push(visibilityRule(item.id))))
}
