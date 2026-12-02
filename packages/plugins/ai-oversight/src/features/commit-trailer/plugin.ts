import type { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { installGitHooks } from "./adapters.js"
import { gitEnvironment, restoreGitEnvironment, trailerLine } from "./domain.js"
import { makeAttribution } from "./use-case.js"

/** Marks the commits OpenCode's agent makes as AI-assisted, naming the model (EU AI Act Article 50(2)). */
export const markCommits = Effect.fn("AiOversight.commitTrailer")(function* (
  ctx: Plugin.Context,
  key: string,
  directory: string,
) {
  // Not yet tried with Git for Windows, whose hooks run under its own shell; a hook it failed to run would skip the
  // repository's own checks.
  if (process.platform === "win32") return yield* Effect.logWarning("AI-assisted commits are not marked on Windows yet")
  // OpenCode started from an agent's command would otherwise hand that command's trailer to every command it runs.
  restoreGitEnvironment(process.env)
  const hooks = yield* Effect.tryPromise(() => installGitHooks(directory)).pipe(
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
})
