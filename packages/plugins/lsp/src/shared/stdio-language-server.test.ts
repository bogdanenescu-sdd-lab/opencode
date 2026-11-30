import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Effect, Exit, Scope } from "effect"
import type { LanguageServer } from "./language-server.js"
import { startLanguageServer } from "./stdio-language-server.js"

// A real typescript-language-server (a dev dependency) on a small project. It runs under Bun, and tsserver comes from
// this package's own typescript dev dependency, so nothing has to be installed globally.
const state = {
  root: "",
  scope: undefined as Scope.Closeable | undefined,
  server: undefined as LanguageServer | undefined,
}

beforeAll(async () => {
  state.root = await mkdtemp(path.join(tmpdir(), "lsp-stdio-"))
  await writeFile(
    path.join(state.root, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true, noEmit: true } }),
  )
  state.scope = await Effect.runPromise(Scope.make())
  state.server = await Effect.runPromise(
    startLanguageServer({
      server: {
        name: "typescript",
        command: [
          process.execPath,
          Bun.resolveSync("typescript-language-server/lib/cli.mjs", import.meta.dir),
          "--stdio",
        ],
        extensions: [".ts"],
        initialization: { tsserver: { path: Bun.resolveSync("typescript/lib/tsserver.js", import.meta.dir) } },
      },
      root: state.root,
      waitMs: 15_000,
    }).pipe(Scope.provide(state.scope)),
  )
})

afterAll(async () => {
  if (state.scope) await Effect.runPromise(Scope.close(state.scope, Exit.void))
  await rm(state.root, { recursive: true, force: true })
})

const diagnostics = (file: string) => Effect.runPromise(state.server!.diagnostics(file))

describe("stdio language server", () => {
  test("reports a type error, then nothing once the file is fixed", async () => {
    const file = path.join(state.root, "a.ts")
    await writeFile(file, "export const count: number = 'one'\n")
    const broken = await diagnostics(file)
    expect(broken).toHaveLength(1)
    expect(broken[0]).toMatchObject({ line: 1, character: 14, severity: "error", source: "typescript", code: "2322" })

    // The second check goes through didChange instead of didOpen.
    await writeFile(file, "export const count: number = 1\n")
    expect(await diagnostics(file)).toEqual([])
  })
})
