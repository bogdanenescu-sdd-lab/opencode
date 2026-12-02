import { appendFile, chmod, mkdir } from "fs/promises"
import path from "path"
import { Effect } from "effect"
import type { Entry } from "./domain.js"

/** The file a day's entries go to, by UTC day: `2026-12-02.jsonl`. */
export function dayFile(directory: string, at: number) {
  return path.join(directory, `${new Date(at).toISOString().slice(0, 10)}.jsonl`)
}

/**
 * Appends one entry as a line of JSON. Lines are only ever added, never rewritten. The folder and files are readable
 * by their owner only, since entries name users and sessions.
 */
export function appendEntry(directory: string, entry: Entry, at: number) {
  return Effect.tryPromise({
    try: async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const file = dayFile(directory, at)
      await appendFile(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
      // appendFile applies the mode only when it creates the file; a file created otherwise keeps its own.
      if (process.platform !== "win32") await chmod(file, 0o600)
    },
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  })
}
