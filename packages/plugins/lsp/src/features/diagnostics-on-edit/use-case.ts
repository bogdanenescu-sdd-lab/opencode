import { Effect } from "effect"
import { collectDiagnostics } from "../../shared/collect.js"
import type { LanguageServers } from "../../shared/language-server.js"
import { insideRoot } from "../../shared/settings.js"
import { editReport } from "./domain.js"

/** Returns the error report to add to an edit's result, or undefined when the changed files have no errors. */
export const reportAfterEdit = Effect.fn("Lsp.reportAfterEdit")(function* (
  ports: { readonly servers: LanguageServers; readonly root: string; readonly maxErrors: number },
  files: ReadonlyArray<string>,
) {
  const checked = files.filter((file) => insideRoot(ports.root, file))
  if (checked.length === 0) return undefined
  const collected = yield* collectDiagnostics(ports.servers, ports.root, checked)
  return editReport(collected.reports, ports.maxErrors)
})
