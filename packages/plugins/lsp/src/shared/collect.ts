import path from "node:path"
import { Effect } from "effect"
import type { FileReport } from "./diagnostic.js"
import { warning, type LanguageServers } from "./language-server.js"

/**
 * Asks each file's server for its diagnostics. Files without a server are listed in `unsupported`; a server that fails
 * is logged and treated as having nothing to report, so diagnostics never block the edit or tool call they follow.
 */
export const collectDiagnostics = Effect.fn("Lsp.collectDiagnostics")(function* (
  servers: LanguageServers,
  root: string,
  files: ReadonlyArray<string>,
) {
  const results = yield* Effect.forEach(
    files,
    (file) =>
      servers.forFile(file).pipe(
        Effect.flatMap((server) => {
          if (server === undefined) return Effect.succeed({ file, supported: false, report: undefined })
          return server.diagnostics(file).pipe(
            Effect.map((diagnostics) => ({
              file,
              supported: true,
              report: { file: display(root, file), diagnostics },
            })),
            Effect.catch((error) =>
              Effect.logWarning(...warning(error)).pipe(Effect.as({ file, supported: true, report: undefined })),
            ),
          )
        }),
      ),
    { concurrency: 4 },
  )
  return {
    reports: results.flatMap((result): FileReport[] => (result.report === undefined ? [] : [result.report])),
    unsupported: results.filter((result) => !result.supported).map((result) => display(root, result.file)),
  }
})

function display(root: string, file: string) {
  return path.relative(root, file)
}
