import path from "node:path"
import type { Plugin, Tool } from "@opencode/plugin/effect"
import { Effect, Option, Schema } from "effect"
import type { LanguageServers } from "../../shared/language-server.js"
import { editTools } from "./domain.js"
import { reportAfterEdit } from "./use-case.js"

// edit, write and patch list the files they changed in their result metadata; edit and write also take `path`.
const ChangedFiles = Schema.Struct({
  files: Schema.Array(Schema.Struct({ file: Schema.String, status: Schema.optionalKey(Schema.String) })),
})
const PathInput = Schema.Struct({ path: Schema.String })

/**
 * Adds the language server's errors to the result of each successful edit, so the model sees its mistakes before the
 * next step. Calls made inside Code Mode are skipped: a Code Mode program receives the tool's structured output, not
 * this text.
 */
export function registerDiagnosticsOnEdit(
  tool: Plugin.Context["tool"],
  ports: { readonly servers: LanguageServers; readonly root: string; readonly maxErrors: number },
) {
  return tool.hook("execute.after", (event) => {
    if (event.status !== "completed" || event.codemode || !editTools.has(event.tool)) return Effect.void
    const files = changedFiles(event.input, event.result.metadata, ports.root)
    return reportAfterEdit(ports, files).pipe(
      Effect.map((report) => {
        if (report === undefined) return
        event.result = { ...event.result, content: appendText(event.result.content, report) }
      }),
    )
  })
}

function changedFiles(input: unknown, metadata: unknown, root: string) {
  const fromMetadata = Option.match(Schema.decodeUnknownOption(ChangedFiles)(metadata), {
    onNone: () => [],
    onSome: (changed) => changed.files.filter((item) => item.status !== "deleted").map((item) => item.file),
  })
  const files =
    fromMetadata.length > 0
      ? fromMetadata
      : Option.match(Schema.decodeUnknownOption(PathInput)(input), {
          onNone: () => [],
          onSome: (value) => [value.path],
        })
  // Paths in results are relative to the project directory unless the file is outside it.
  return [...new Set(files.map((file) => path.resolve(root, file)))]
}

function appendText(content: Tool.Result["content"], text: string): Tool.Result["content"] {
  if (content === undefined) return text
  if (typeof content === "string") return content === "" ? text : `${content}\n\n${text}`
  return [...content, { type: "text", text }]
}
