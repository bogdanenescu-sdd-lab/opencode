import path from "node:path"
import { pathToFileURL } from "node:url"
import { Effect, Option, Schema } from "effect"
import { severityFrom, type Diagnostic } from "./diagnostic.js"
import { concat, decode, encode } from "./jsonrpc.js"
import { LspError, type LanguageServer } from "./language-server.js"
import { languageID, type ServerSettings } from "./settings.js"

/**
 * Adapter: runs a language server over stdio for the lifetime of the surrounding scope. Shutdown is sent when the scope
 * closes, and the process is killed if it doesn't exit.
 */
export function startLanguageServer(input: {
  readonly server: ServerSettings
  readonly root: string
  readonly waitMs: number
}) {
  return Effect.acquireRelease(
    Effect.tryPromise({
      try: () => connect(input.server, input.root),
      catch: (cause) => new LspError({ message: `Unable to start the ${input.server.name} language server`, cause }),
    }),
    (client) => Effect.promise(() => client.close()),
  ).pipe(
    Effect.map(
      (client): LanguageServer => ({
        diagnostics: (file) =>
          Effect.tryPromise({
            try: () => client.diagnostics(file, input.waitMs),
            catch: (cause) => new LspError({ message: `Unable to get diagnostics for ${file}`, cause }),
          }),
      }),
    ),
  )
}

// Messages from the server are untrusted input, so each one is validated before it's used.
const Response = Schema.Struct({
  id: Schema.Number,
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
})
const Request = Schema.Struct({
  id: Schema.Union([Schema.Number, Schema.String]),
  method: Schema.String,
  params: Schema.optionalKey(Schema.Unknown),
})
const ConfigurationParams = Schema.Struct({ items: Schema.Array(Schema.Unknown) })
const PublishDiagnostics = Schema.Struct({
  method: Schema.Literal("textDocument/publishDiagnostics"),
  params: Schema.Struct({
    uri: Schema.String,
    diagnostics: Schema.Array(
      Schema.Struct({
        range: Schema.Struct({ start: Schema.Struct({ line: Schema.Number, character: Schema.Number }) }),
        severity: Schema.optionalKey(Schema.Number),
        message: Schema.String,
        source: Schema.optionalKey(Schema.String),
        code: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
      }),
    ),
  }),
})

// After the first report for a change, wait this long for follow-up reports (servers often send syntax errors first).
const settleMs = 300
const shutdownMs = 1_000

async function connect(server: ServerSettings, root: string) {
  const child = Bun.spawn({
    cmd: [...server.command],
    cwd: root,
    env: { ...process.env, ...server.env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  })
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  const reports = new Map<string, { count: number; diagnostics: ReadonlyArray<Diagnostic> }>()
  const waiters = new Set<() => void>()
  const versions = new Map<string, number>()
  const state = { nextID: 1, buffer: new Uint8Array(0) as Uint8Array, exited: false }

  const send = (message: object) => {
    child.stdin.write(encode({ jsonrpc: "2.0", ...message }))
    child.stdin.flush()
  }
  const request = (method: string, params: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      if (state.exited) return reject(new Error(`${server.name} language server has exited`))
      const id = state.nextID++
      pending.set(id, { resolve, reject })
      send({ id, method, params })
    })
  const notify = (method: string, params: unknown) => send({ method, params })

  const dispatch = (message: unknown) => {
    const published = Schema.decodeUnknownOption(PublishDiagnostics)(message)
    if (Option.isSome(published)) {
      const uri = published.value.params.uri
      reports.set(uri, {
        count: (reports.get(uri)?.count ?? 0) + 1,
        diagnostics: published.value.params.diagnostics.map((item) => ({
          line: item.range.start.line + 1,
          character: item.range.start.character + 1,
          severity: severityFrom(item.severity),
          message: item.message,
          ...(item.source === undefined ? {} : { source: item.source }),
          ...(item.code === undefined ? {} : { code: String(item.code) }),
        })),
      })
      waiters.forEach((wake) => wake())
      return
    }
    const incoming = Schema.decodeUnknownOption(Request)(message)
    if (Option.isSome(incoming)) return answer(incoming.value)
    const response = Schema.decodeUnknownOption(Response)(message)
    if (Option.isNone(response)) return
    const call = pending.get(response.value.id)
    pending.delete(response.value.id)
    if (response.value.error !== undefined) return call?.reject(new Error(response.value.error.message))
    call?.resolve(response.value.result)
  }

  // The client advertises no settings, so configuration requests get one empty value per item and the rest get null.
  const answer = (incoming: typeof Request.Type) => {
    const configuration = Schema.decodeUnknownOption(ConfigurationParams)(incoming.params)
    const result =
      incoming.method === "workspace/configuration" && Option.isSome(configuration)
        ? configuration.value.items.map(() => null)
        : null
    send({ id: incoming.id, result })
  }

  void (async () => {
    for await (const chunk of child.stdout) {
      const decoded = decode(concat(state.buffer, chunk))
      state.buffer = decoded.rest
      decoded.messages.forEach(dispatch)
    }
    state.exited = true
    pending.forEach((call) => call.reject(new Error(`${server.name} language server has exited`)))
    pending.clear()
    waiters.forEach((wake) => wake())
  })()

  const rootUri = pathToFileURL(root).href
  await request("initialize", {
    processId: process.pid,
    rootUri,
    workspaceFolders: [{ uri: rootUri, name: path.basename(root) }],
    capabilities: {
      textDocument: { synchronization: { dynamicRegistration: false }, publishDiagnostics: {} },
      workspace: { configuration: true, workspaceFolders: true },
    },
    ...(server.initialization === undefined ? {} : { initializationOptions: server.initialization }),
  })
  notify("initialized", {})

  // Resolves once `uri` has more than `seen` reports, or when `ms` pass. Never rejects.
  const reportAfter = (uri: string, seen: number, ms: number) =>
    new Promise<boolean>((resolve) => {
      const done = (value: boolean) => {
        clearTimeout(timer)
        waiters.delete(check)
        resolve(value)
      }
      const check = () => {
        if ((reports.get(uri)?.count ?? 0) > seen) return done(true)
        if (state.exited) done(false)
      }
      const timer = setTimeout(() => done(false), ms)
      waiters.add(check)
      check()
    })

  return {
    diagnostics: async (file: string, waitMs: number) => {
      if (state.exited) throw new Error(`${server.name} language server has exited`)
      const uri = pathToFileURL(file).href
      const text = await Bun.file(file).text()
      const version = (versions.get(uri) ?? 0) + 1
      versions.set(uri, version)
      const seen = reports.get(uri)?.count ?? 0
      if (version === 1)
        notify("textDocument/didOpen", { textDocument: { uri, languageId: languageID(file), version, text } })
      if (version > 1) notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] })
      // A server that has nothing new to say may not report at all, so a timeout returns the last known report.
      if (await reportAfter(uri, seen, waitMs)) await settle(uri)
      return reports.get(uri)?.diagnostics ?? []
    },
    close: async () => {
      if (state.exited) return
      await Promise.race([request("shutdown", null).catch(() => undefined), Bun.sleep(shutdownMs)])
      if (!state.exited) notify("exit", null)
      await Promise.race([child.exited, Bun.sleep(shutdownMs)])
      child.kill()
    },
  }

  async function settle(uri: string) {
    const seen = reports.get(uri)?.count ?? 0
    if (await reportAfter(uri, seen, settleMs)) await settle(uri)
  }
}
