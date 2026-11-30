import path from "node:path"
import { Effect } from "effect"
import { collectDiagnostics } from "../../shared/collect.js"
import type { LanguageServers } from "../../shared/language-server.js"
import { insideRoot } from "../../shared/settings.js"
import { toolReport } from "./domain.js"

export const checkFiles = Effect.fn("Lsp.checkFiles")(function* (
  ports: { readonly servers: LanguageServers; readonly root: string },
  paths: ReadonlyArray<string>,
) {
  const files = [...new Set(paths.map((file) => path.resolve(ports.root, file)))]
  const inside = files.filter((file) => insideRoot(ports.root, file))
  const collected = yield* collectDiagnostics(ports.servers, ports.root, inside)
  return toolReport({ ...collected, outside: files.filter((file) => !insideRoot(ports.root, file)) })
})
