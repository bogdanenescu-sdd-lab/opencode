import os from "os"
import { Plugin } from "@opencode/plugin/effect"
import { Clock, Effect, Schedule, Semaphore, Stream } from "effect"
import { eventTypes, toEntry, type ToolNames } from "./src/features/record/domain.js"
import { appendEntry, pruneFiles, type ChainState } from "./src/features/record/store.js"
import { readSettings } from "./src/shared/settings.js"

export default Plugin.define({
  id: "opencode.audit-trail",
  effect: Effect.fn("AuditTrail.plugin")(function* (ctx) {
    const result = yield* Effect.promise(() => readSettings(process.env, process.platform))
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
          yield* writing.withPermit(appendEntry(settings.directory, entry, at, recorder.run, recorder.chain))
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
