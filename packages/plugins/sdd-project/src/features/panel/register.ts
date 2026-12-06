import type { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import type { ProjectCli } from "../../shared/cli.js"
import { Definition } from "../../shared/rpc.js"
import { marker, readStatus, watchFiles } from "./use-case.js"

/**
 * Offers the panel its `status` and tells it when to read it again. Until the panel first asks, only the project's
 * configuration is watched, so a folder that becomes a project shows up too.
 */
export const registerPanel = Effect.fn("SddProject.panel")(function* (rpc: Plugin.Context["rpc"], cli: ProjectCli, cwd: string) {
  const known = { files: [marker(cwd)] as readonly string[] }
  const registration = yield* rpc.register(Definition, {
    status: () =>
      readStatus(cli, cwd).pipe(
        Effect.tap((snapshot) =>
          Effect.sync(() => {
            if (snapshot !== null) known.files = [marker(cwd), ...snapshot.files]
          }),
        ),
      ),
  })
  yield* watchFiles(
    () => known.files,
    () => registration.events.emit("changed", { directory: cwd }).pipe(Effect.ignore),
    "1 second",
  ).pipe(Effect.forkScoped)
})
