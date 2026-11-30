import type { Status, Summary } from "../../rpc.js"

/** Port: what the terminal view needs from OpenCode and from the plugin's RPC. */
export interface ViewPorts {
  readonly summary: (sessionID: string) => Promise<Summary | null>
  readonly status: (sessionID: string | undefined) => Promise<Status>
  /** Rates a turn of the session. `ok` when Langfuse stored it, otherwise `message` says what went wrong. */
  readonly rate: (
    sessionID: string,
    traceId: string,
    rating: "good" | "bad",
  ) => Promise<{ readonly ok: boolean; readonly message?: string }>
  /** Calls the listener when the plugin says a session's figures moved. Returns a function that stops listening. */
  readonly onChanged: (listener: (sessionID: string) => void) => () => void
  /** Calls the listener when the connection to the server returns, since changes published meanwhile were missed. */
  readonly onReconnect: (listener: () => void) => () => void
  readonly now: () => number
  /** Calls `run` every `ms` until the returned function is called. */
  readonly every: (ms: number, run: () => void) => () => void
  /** Calls `run` once after `ms`, unless the returned function is called first. */
  readonly after: (ms: number, run: () => void) => () => void
}
