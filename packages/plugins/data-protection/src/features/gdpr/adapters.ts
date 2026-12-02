import { mkdir, writeFile } from "fs/promises"
import path from "path"
import type { Plugin } from "@opencode/plugin/tui"
import { Effect } from "effect"
import type { SessionEntry } from "./domain.js"
import type { SessionArchive } from "./use-case.js"

type Client = Plugin.Context["client"]
type Listed = Awaited<ReturnType<Client["session"]["list"]>>
type SessionID = Listed["data"][number]["id"]

/** The sessions OpenCode stores, through the client the terminal UI uses. */
export function clientArchive(client: Client): SessionArchive<SessionID> {
  return {
    all: () =>
      Effect.tryPromise({
        try: async () => {
          const sessions: SessionEntry<SessionID>[] = []
          for (let cursor: Listed["cursor"]["next"] = undefined, first = true; first || cursor; first = false) {
            const page: Listed = await client.session.list({ limit: 200, ...(cursor ? { cursor } : {}) })
            sessions.push(
              ...page.data.map((session) => ({
                id: session.id,
                title: session.title ?? "",
                ...(session.parentID === undefined ? {} : { parentID: session.parentID }),
              })),
            )
            cursor = page.cursor.next
          }
          return sessions
        },
        catch: (cause) => new Error(`could not list sessions: ${String(cause)}`),
      }),
    transcript: (id) =>
      Effect.tryPromise({
        try: () => client.experimental.session.export({ sessionID: id }),
        catch: (cause) => new Error(`could not read session ${id}: ${String(cause)}`),
      }),
    remove: (id) =>
      Effect.tryPromise({
        try: () => client.session.remove({ sessionID: id }),
        catch: (cause) => new Error(`could not remove session ${id}: ${String(cause)}`),
      }),
  }
}

/**
 * Writes the export readable by its owner only, since it holds everything the sessions held. An existing file is never
 * replaced.
 */
export async function writeExport(directory: string, name: string, content: unknown) {
  await mkdir(directory, { recursive: true })
  const file = path.join(directory, name)
  await writeFile(file, `${JSON.stringify(content, null, 2)}\n`, { mode: 0o600, flag: "wx" })
  return file
}
