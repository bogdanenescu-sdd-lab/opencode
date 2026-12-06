// The server part of the project panel (HX-14): answers the panel's `status` with `sdd-harness status --json`, run
// as a process of its own like every other project command, and says `changed` when one of the files that status is
// read from moves.

import { existsSync, statSync } from "node:fs"
import path from "node:path"
import { type Duration, Effect, Option, Schema } from "effect"
import type { ProjectCli } from "../../shared/cli.js"
import { Snapshot } from "../../shared/rpc.js"

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Snapshot))

/** The project's status, or null when the folder is not a project or the project tool could not say. */
export function readStatus(cli: ProjectCli, cwd: string) {
  if (!existsSync(marker(cwd))) return Effect.succeed(null)
  return cli.run(["status", "--json"], cwd).pipe(
    Effect.map((done) => (done.code === 0 ? Option.getOrNull(decode(done.stdout)) : null)),
  )
}

/**
 * Calls `changed` whenever one of `files()` is written, created or removed, checking every `interval`. It compares
 * modification times instead of watching: the engine saves by renaming a new file over the old one, which a watch on
 * the file itself stops seeing after the first save, and the state folder only appears with the first run.
 */
export function watchFiles(files: () => readonly string[], changed: () => Effect.Effect<void>, interval: Duration.Input) {
  const seen = { last: fingerprint(files()) }
  return Effect.forever(
    Effect.sleep(interval).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          const now = fingerprint(files())
          if (now === seen.last) return Effect.void
          seen.last = now
          return changed()
        }),
      ),
    ),
  )
}

/** A project has `.harness/project.yaml` (sdd-harness init and adopt write it). */
export function marker(cwd: string) {
  return path.join(cwd, ".harness", "project.yaml")
}

function fingerprint(files: readonly string[]) {
  return files.map((file) => (existsSync(file) ? statSync(file).mtimeMs : -1)).join(",")
}
