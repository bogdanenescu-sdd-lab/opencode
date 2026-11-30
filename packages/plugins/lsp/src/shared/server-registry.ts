import path from "node:path"
import { Effect, Scope } from "effect"
import { warning, type LanguageServer, type LanguageServers } from "./language-server.js"
import { serverFor, type ServerSettings, type Settings } from "./settings.js"
import { startLanguageServer } from "./stdio-language-server.js"

/**
 * Adapter: starts each configured server the first time a file needs it, and keeps it running in the plugin's scope.
 * A server whose command isn't installed, or that fails to start, is skipped for the rest of the plugin's lifetime.
 */
export const serverRegistry = Effect.fn("Lsp.serverRegistry")(function* (input: {
  readonly settings: Settings
  readonly root: string
  readonly scope: Scope.Scope
}) {
  const servers = new Map(
    yield* Effect.forEach(input.settings.servers, (server) =>
      Effect.cached(start(server, input)).pipe(Effect.map((get) => [server.name, get] as const)),
    ),
  )
  return {
    forFile: (file) => {
      const server = serverFor(input.settings, file)
      return server === undefined ? Effect.succeed(undefined) : (servers.get(server.name) ?? Effect.succeed(undefined))
    },
  } satisfies LanguageServers
})

function start(
  server: ServerSettings,
  input: { readonly settings: Settings; readonly root: string; readonly scope: Scope.Scope },
): Effect.Effect<LanguageServer | undefined> {
  if (!installed(server.command[0], input.root))
    return Effect.logWarning(`lsp: ${server.command[0]} is not installed; ${server.name} files won't be checked`).pipe(
      Effect.as(undefined),
    )
  return startLanguageServer({ server, root: input.root, waitMs: input.settings.waitMs }).pipe(
    Scope.provide(input.scope),
    Effect.catch((error) => Effect.logWarning(...warning(error)).pipe(Effect.as(undefined))),
  )
}

function installed(command: string, root: string) {
  if (command.includes("/") || command.includes("\\")) return Bun.file(path.resolve(root, command)).size > 0
  return Bun.which(command) !== null
}
