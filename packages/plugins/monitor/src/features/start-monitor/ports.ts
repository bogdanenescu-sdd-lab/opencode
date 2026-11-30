import type { Tool } from "@opencode/plugin/effect"
import type { Effect } from "effect"

export type SessionID = Tool.Context["sessionID"]

/** Reads what a background command appended to its output file since `offset` (in bytes). */
export interface OutputSource {
  readonly read: (path: string, offset: number) => Effect.Effect<{ text: string; offset: number }, Tool.Error>
}

/** Posts a message into the session. `resume` wakes an idle session; otherwise it waits for the next wake. */
export interface Notifier {
  readonly notify: (sessionID: SessionID, text: string, options: { resume: boolean }) => Effect.Effect<void>
}

/** Completes when the shell exits. Never completes when that can't be observed; the timeout covers that case. */
export interface ShellExits {
  readonly wait: (shellID: string) => Effect.Effect<void>
}
