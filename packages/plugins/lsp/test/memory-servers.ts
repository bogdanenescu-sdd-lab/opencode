import { Effect } from "effect"
import type { Diagnostic } from "../src/shared/diagnostic.js"
import { LspError, type LanguageServers } from "../src/shared/language-server.js"

/**
 * In-memory servers for use-case tests: `byFile` maps an absolute path to its diagnostics, or to "fail" for a server
 * error. Files ending in .md have no server. The real stdio adapter has its own test against typescript-language-server.
 */
export function memoryServers(byFile: Record<string, ReadonlyArray<Diagnostic> | "fail">): LanguageServers {
  return {
    forFile: (file) =>
      Effect.succeed(
        file.endsWith(".md")
          ? undefined
          : {
              diagnostics: (target: string) => {
                const result = byFile[target] ?? []
                return result === "fail"
                  ? Effect.fail(new LspError({ message: "server crashed" }))
                  : Effect.succeed(result)
              },
            },
      ),
  }
}
