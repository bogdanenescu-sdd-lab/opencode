import type { Plugin } from "@opencode/plugin/effect"
import { Effect, Schema } from "effect"
import type { LanguageServers } from "../../shared/language-server.js"
import { maxDiagnostics } from "./domain.js"
import { checkFiles } from "./use-case.js"

const description = `Check files for errors and warnings with the project's language server (TypeScript, Python, or any server configured for the lsp plugin), without running a build.

Edits already report new errors automatically, so use this to check files you didn't just edit, or to see warnings too. Paths are relative to the project directory. Shows up to ${maxDiagnostics} diagnostics.`

const Input = Schema.Struct({
  paths: Schema.Array(Schema.String).check(Schema.isMinLength(1)).annotate({ description: "Files to check" }),
})

export function registerDiagnosticsTool(
  tool: Plugin.Context["tool"],
  ports: { readonly servers: LanguageServers; readonly root: string },
) {
  return tool.transform((editor) =>
    editor.add({
      name: "diagnostics",
      description,
      input: Input,
      execute: (input) => checkFiles(ports, input.paths).pipe(Effect.map((content) => ({ content }))),
    }),
  )
}
