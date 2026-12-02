import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { installGitHooks } from "./src/features/commit-trailer/adapters.js"
import { gitEnvironment, restoreGitEnvironment, trailerLine } from "./src/features/commit-trailer/domain.js"
import { makeAttribution } from "./src/features/commit-trailer/use-case.js"
import { readSettings } from "./src/shared/settings.js"

// Marks the commits OpenCode's agent makes as AI-assisted, naming the model (EU AI Act Article 50(2)). The notice and
// its acknowledgement run in the terminal UI (tui.tsx).
export default Plugin.define({
  id: "opencode.ai-oversight",
  effect: Effect.fn("AiOversight.plugin")(function* (ctx) {
    const result = yield* Effect.promise(() => readSettings(process.env, process.platform))
    if (result.status === "invalid")
      return yield* Effect.logError(`AI oversight settings ${result.path} are invalid: ${result.error}`)
    if (result.status === "off" || result.settings.commitTrailer === undefined) return
    // Not yet tried with Git for Windows, whose hooks run under its own shell; a hook it failed to run would skip the
    // repository's own checks.
    if (process.platform === "win32")
      return yield* Effect.logWarning("AI-assisted commits are not marked on Windows yet")
    // OpenCode started from an agent's command would otherwise hand that command's trailer to every command it runs.
    restoreGitEnvironment(process.env)
    const key = result.settings.commitTrailer.key
    const hooks = yield* Effect.tryPromise(() => installGitHooks(result.settings.directory)).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("could not install the git hooks that mark AI-assisted commits", { cause }).pipe(
          Effect.as(undefined),
        ),
      ),
    )
    // Without our hooks folder git would run no hooks at all, so nothing is pointed at it.
    if (hooks === undefined) return

    const attribution = makeAttribution()
    yield* ctx.session.hook("model.request", (request) =>
      Effect.sync(() => {
        if (request.kind === "primary") attribution.requested(request.sessionID, request.model)
      }),
    )
    yield* ctx.tool.hook("execute.before", (call) => Effect.sync(() => attribution.started(call)))
    yield* ctx.tool.hook("execute.after", (call) => Effect.sync(() => attribution.ended(call.id)))
    yield* ctx.shell.hook("create.before", (invocation) =>
      Effect.sync(() => {
        const agent = attribution.take(invocation.command)
        // A command for another machine gets no PATH from here; our hooks folder isn't there, and pointing git at a
        // folder that doesn't exist would turn off the repository's hooks.
        if (agent === undefined || invocation.env.PATH === undefined) return
        const added = gitEnvironment(invocation.env, hooks, trailerLine(key, agent.model))
        if (added) Object.assign(invocation.env, added)
      }),
    )
  }),
})
