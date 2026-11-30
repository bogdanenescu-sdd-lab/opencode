// SK-0 spike: a throwaway plugin that checks whether the plugin API can do what the skills backlog needs. Each check
// writes one line to $SPIKE_LOG, and the fake model (`fake-model.ts`) logs what it was sent, so a run shows whether a
// hook's change reached the model. Load it from a project's opencode.jsonc: { "plugins": [{ "package": "<this file>" }] }

import { appendFileSync } from "node:fs"
import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"

const log = (check: string, detail: unknown) =>
  Effect.sync(() =>
    appendFileSync(process.env.SPIKE_LOG ?? "/dev/null", `${JSON.stringify({ check, detail, at: Date.now() })}\n`),
  )

export default Plugin.define({
  id: "opencode.skills.spike",
  effect: Effect.fn("SkillsSpike.plugin")(function* (ctx) {
    // (a) The context hook runs before each model call. Can it add to the system prompt?
    yield* ctx.session.hook("context", (input) =>
      Effect.gen(function* () {
        input.system.push({ type: "text", text: "SPIKE-SYSTEM-MARKER" })
        yield* log("a.context", {
          sessionID: input.sessionID,
          system: input.system.length,
          tools: Object.keys(input.tools),
        })
      }),
    )

    // (e) Can the skill tool's result be rewritten after it runs?
    yield* ctx.tool.hook("execute.after", (input) =>
      Effect.gen(function* () {
        if (input.tool !== "skill" || input.status !== "completed") return
        const before =
          typeof input.result.content === "string" ? input.result.content : JSON.stringify(input.result.content)
        input.result = { ...input.result, content: `${before}\nSPIKE-REWRITTEN-RESULT` }
        yield* log("e.skill-result", { input: input.input, before: before.slice(0, 200) })
      }),
    )

    // (c) Can a plugin decide a permission? Deny the `blocked` skill, allow the `asked` one that config says to ask about.
    yield* ctx.permission.hook("evaluate", (input) =>
      Effect.gen(function* () {
        const before = input.effect
        if (input.action === "skill" && input.resources.includes("blocked")) input.effect = "deny"
        if (input.action === "skill" && input.resources.includes("asked")) input.effect = "allow"
        yield* log("c.permission", { action: input.action, resources: input.resources, before, after: input.effect })
      }),
    )

    // (b) A command with arguments, and (d) a child session that runs and is waited for.
    yield* ctx.command.transform((editor) => {
      editor.add({
        name: "spike-args",
        description: "Spike: echoes its arguments into a prompt",
        execute: (input) =>
          Effect.gen(function* () {
            yield* log("b.command", { text: input.prompt.text, delivery: input.delivery })
            yield* ctx.session.prompt({ sessionID: input.sessionID, text: `SPIKE-ARGS=[${input.prompt.text}]` })
          }),
      })
      editor.add({
        name: "spike-fork",
        description: "Spike: runs a prompt in a child session and reports back",
        execute: (input) =>
          Effect.gen(function* () {
            const parent = yield* ctx.session.get({ sessionID: input.sessionID })
            const child = yield* ctx.session.create({
              parentID: input.sessionID,
              title: "spike child",
              // Without a model the child falls back to the default provider, not the parent's model.
              ...(parent.model === undefined ? {} : { model: parent.model }),
              permissions: [{ action: "skill", resource: "*", effect: "deny" }],
            })
            yield* log("d.child-created", { child: child.id, parent: parent.id })
            yield* ctx.session.prompt({ sessionID: child.id, text: `CHILD-PROMPT ${input.prompt.text}` })
            yield* ctx.session.wait({ sessionID: child.id })
            const messages = yield* ctx.session.context({ sessionID: child.id })
            yield* log("d.child-done", {
              child: child.id,
              messages: messages.length,
              last: JSON.stringify(messages.at(-1)).slice(0, 400),
            })
            yield* ctx.session.synthetic({
              sessionID: input.sessionID,
              text: `SPIKE-CHILD-RESULT from ${child.id}`,
              description: "spike child result",
            })
          }).pipe(Effect.tapCause((cause) => log("d.error", String(cause)))),
      })
    })
    // (f) Can a plugin change a skill another source added? Hide `blocked` from the model's list of skills.
    yield* ctx.skill.transform((editor) => {
      const seen = editor.list().map((skill) => skill.id)
      editor.update("blocked", (skill) => {
        skill.autoinvoke = false
      })
      appendFileSync(
        process.env.SPIKE_LOG ?? "/dev/null",
        `${JSON.stringify({ check: "f.transform", detail: { seen } })}\n`,
      )
    })
    const skills = yield* ctx.skill.list().pipe(Effect.orDie)
    yield* log("loaded", { skills: skills.data.map((skill) => skill.id) })
  }),
})
