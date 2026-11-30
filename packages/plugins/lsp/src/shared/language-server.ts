import { Data, type Effect } from "effect"
import type { Diagnostic } from "./diagnostic.js"

export class LspError extends Data.TaggedError("LspError")<{ readonly message: string; readonly cause?: unknown }> {}

/** Port: one running language server. */
export interface LanguageServer {
  /** Sends the file's current contents to the server and returns the diagnostics it reports for them. */
  readonly diagnostics: (file: string) => Effect.Effect<ReadonlyArray<Diagnostic>, LspError>
}

/** Port: finds the server for a file, starting it on first use. Undefined when none is configured or it can't start. */
export interface LanguageServers {
  readonly forFile: (file: string) => Effect.Effect<LanguageServer | undefined>
}

/** Log arguments for an LspError, leaving out the cause when there is none. */
export function warning(error: LspError): [string, ...unknown[]] {
  const message = `lsp: ${error.message}`
  return error.cause === undefined ? [message] : [message, error.cause]
}
