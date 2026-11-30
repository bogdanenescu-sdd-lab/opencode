// KL-0 spike: a throwaway plugin that checks what the known-limits backlog needs. Each check writes a line to
// $SPIKE_LOG; the fake model logs what it received. Load it next to the skills plugin from a folder whose
// package.json exports ./server to this file.

import { appendFileSync } from "node:fs"
import { Plugin, Skill, Tool } from "@opencode/plugin/effect"
import { Effect } from "effect"

const log = (check: string, detail: unknown) =>
  Effect.sync(() =>
    appendFileSync(process.env.SPIKE_LOG ?? "/dev/null", `${JSON.stringify({ check, detail, at: Date.now() })}\n`),
  )

export default Plugin.define({
  id: "opencode.skills.limits-spike",
  effect: Effect.fn("LimitsSpike.plugin")(function* (ctx) {
    yield* ctx.session.hook("context", (input) =>
      Effect.gen(function* () {
        const last = input.messages.at(-1)
        const text = last?.role === "user" ? last.content.map((part) => ("text" in part ? part.text : "")).join("") : ""
        // (a) Can a request option carry reasoning effort to an OpenAI-compatible provider?
        if (text.includes("[effort]")) {
          input.options.reasoningEffort = "high"
          input.options.reasoning_effort = "high"
        }
        // (b) Does the stored message's metadata come back here, with the attached skill's text?
        yield* log("b.messages", {
          last: { role: last?.role, metadata: last?.metadata, text: text.slice(0, 300) },
          count: input.messages.length,
        })
        // (c) Can a message's text be rewritten before the model sees it?
        if (last?.role === "user" && text.includes("[rewrite]")) {
          const parts = last.content.map((part) =>
            part.type === "text" ? { ...part, text: part.text.replace("[rewrite]", "REWRITTEN-BY-PLUGIN") } : part,
          )
          input.messages[input.messages.length - 1] = { ...last, content: parts }
        }
      }),
    )

    // (d) Can a hook block a tool before it runs, and see what follows it and the session going idle?
    yield* ctx.tool.hook("execute.before", (input) =>
      Effect.gen(function* () {
        yield* log("d.before", { tool: input.tool, input: input.input })
        if (input.tool === "skill" && JSON.stringify(input.input).includes("blocked")) {
          return yield* new Tool.Error({ message: "Blocked by a PreToolUse hook (spike)." })
        }
      }),
    )
    yield* ctx.session.hook("prompt", (input) => log("d.prompt", { text: input.prompt.text.slice(0, 80) }))
    yield* ctx.session.hook("experimental.idle", (input) => log("d.idle", { sessionID: input.sessionID }))

    // (b) A command that sends only what was typed, with the skill attached and a marker in the metadata.
    yield* ctx.command.transform((editor) =>
      editor.add({
        name: "spike-attach",
        description: "Spike: sends the typed text with the greet skill attached",
        execute: (input) =>
          ctx.session.prompt({
            sessionID: input.sessionID,
            text: `/greet ${input.prompt.text}`,
            skills: [{ id: Skill.ID.make("greet") }],
            metadata: { "spike.skill": "greet", "spike.args": input.prompt.text },
          }),
      }),
    )
  }),
})
