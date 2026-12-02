import os from "os"
import { Plugin } from "@opencode/plugin/effect"
import { Clock, Effect, Schedule, Semaphore, Stream } from "effect"
import { eventTypes, toEntry, type ToolNames } from "./src/features/record/domain.js"
import { otlpSender } from "./src/features/export/adapters.js"
import { logsURL, resolveHeaders } from "./src/features/export/domain.js"
import { makeExporter } from "./src/features/export/use-case.js"
import { appendEntry, pruneFiles, type ChainState } from "./src/features/record/store.js"
import { auditStatus } from "./src/features/compliance/status.js"
import { complianceDefinition, fingerprint } from "./src/shared/compliance.js"
import { readSettings, type ExportSettings } from "./src/shared/settings.js"

export default Plugin.define({
  id: "opencode.audit-trail",
  effect: Effect.fn("AuditTrail.plugin")(function* (ctx) {
    const result = yield* Effect.promise(() => readSettings(process.env, process.platform))
    const sha256 = result.status === "off" ? undefined : yield* Effect.promise(() => fingerprint(result.path))
    const status = { exporting: false }
    // Registered first, so `/compliance` can tell a plugin that is off from one that is not installed.
    yield* ctx.rpc
      .register(complianceDefinition("opencode.audit-trail.compliance"), {
        status: () => Effect.sync(() => auditStatus(result, sha256, status.exporting)),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("could not offer the compliance status", { cause })))
    if (result.status === "off") return
    if (result.warning)
      yield* Effect.logError(
        `audit trail settings ${result.path} are invalid, so the defaults apply: ${result.warning}`,
      )
    const settings = result.settings
    yield* Effect.logInfo(`audit trail records to ${settings.directory}`)

    const actor = settings.user ? { user: os.userInfo().username, host: os.hostname() } : undefined
    const tools: ToolNames = new Map()
    // One writer, so entries keep their order and lines never interleave.
    const writing = yield* Semaphore.make(1)
    const recorder = recorderSlot()
    const exporter = yield* startExport(settings.export, recorder.run, ctx.app.version)
    status.exporting = exporter !== undefined
    const self = Symbol("audit-trail")
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (recorder.owner === self) recorder.owner = undefined
      }),
    )
    yield* ctx.event.subscribe({ types: [...eventTypes] }).pipe(
      // Every copy of the plugin is handed every event, so one of them records: the first to see an event while none
      // does. That is usually the copy loaded first, which is subscribed before any later location's first events.
      Stream.filter(() => {
        recorder.owner ??= self
        return recorder.owner === self
      }),
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          const at = event.created
          const entry = toEntry(event, at, actor, tools)
          if (entry === undefined) return
          const written = yield* writing.withPermit(
            appendEntry(settings.directory, entry, at, recorder.run, recorder.chain),
          )
          if (exporter) yield* exporter.offer(written)
        }).pipe(
          // A failed write is reported and the next event is still recorded.
          Effect.catchCause((cause) => Effect.logError("could not write to the audit trail", { cause })),
        ),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
    // Day files past the retention period are removed at start-up and then daily, by whichever copy records.
    yield* Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => {
        recorder.owner ??= self
        return recorder.owner === self
          ? writing.withPermit(pruneFiles(settings.directory, now, settings.retentionDays))
          : Effect.succeed(0)
      }),
      Effect.tap((removed) =>
        removed > 0 ? Effect.logInfo(`removed ${removed} audit trail files past their retention`) : Effect.void,
      ),
      Effect.catchCause((cause) => Effect.logError("could not apply the audit trail's retention", { cause })),
      Effect.repeat(Schedule.spaced("1 day")),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})

/**
 * Sends a copy of the record to an OpenTelemetry collector when the settings name one. Settings that cannot be used
 * turn the export off with an error in the log; the local record goes on.
 */
const startExport = Effect.fn("AuditTrail.startExport")(function* (
  settings: ExportSettings | undefined,
  run: string,
  version: string,
) {
  if (settings === undefined) return undefined
  const url = logsURL(settings.endpoint)
  if (url === undefined) {
    yield* Effect.logError(
      `the audit export is off: ${settings.endpoint} is not an https address, or http to this machine`,
    )
    return undefined
  }
  const headers = resolveHeaders(settings.headers, process.env)
  if (!headers.ok) {
    yield* Effect.logError(`the audit export is off: ${headers.error}`)
    return undefined
  }
  const exporter = makeExporter({
    send: otlpSender({ url, headers: headers.headers, timeoutMs: 15_000 }),
    resource: { run, version },
    intervalSeconds: settings.intervalSeconds,
  })
  yield* exporter.run.pipe(Effect.forkScoped({ startImmediately: true }))
  // What is still queued when the plugin unloads gets one last try.
  yield* Effect.addFinalizer(() => exporter.flush)
  yield* Effect.logInfo(`the audit trail is copied to ${url}`)
  return exporter
})

/**
 * Which copy of the plugin records. OpenCode loads the plugin once per open location (project directory), each copy
 * with its own module instance, and gives every copy every event. The global object is the only state those copies
 * share in one process, so the slot lives there under a registered symbol.
 */
function recorderSlot() {
  const key = Symbol.for("opencode.audit-trail.recorder")
  const shared = globalThis as typeof globalThis & { [key: symbol]: Recorder | undefined }
  // `run` names this process's chain file and `chain` is where it stands, so a copy taking over continues it.
  shared[key] ??= { run: Math.random().toString(36).slice(2, 8), chain: { hash: "" } }
  return shared[key]
}

interface Recorder {
  owner?: symbol
  readonly run: string
  readonly chain: ChainState
}
