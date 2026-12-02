import { Plugin } from "@opencode/plugin/effect"
import { Clock, Effect, Schedule, Stream } from "effect"
import { Definition } from "./src/rpc.js"
import { processErasures, requestErasure, type ErasureStore } from "./src/features/erasure/use-case.js"
import { langfuseStatus } from "./src/features/compliance/status.js"
import { residencyWarning } from "./src/features/residency/domain.js"
import { complianceDefinition } from "./src/shared/compliance.js"
import { monitorConnection } from "./src/features/connection/use-case.js"
import { summaryHandlers } from "./src/features/summary/handlers.js"
import { createFeedback, type Feedback } from "./src/features/feedback/use-case.js"
import { createHistory, type History } from "./src/features/history/use-case.js"
import { createSummaries } from "./src/features/summary/domain.js"
import { defaultInterval, startPublisher } from "./src/features/summary/publisher.js"
import { observe } from "./src/features/summary/use-case.js"
import { httpTraceSink, sharedIds } from "./src/features/trace-export/adapters.js"
import { eventTypesFor, toTraceEvents } from "./src/features/trace-export/events.js"
import { startExporter, type Exporter } from "./src/features/trace-export/exporter.js"
import { closeOpenTurns, exportTraces, joinSenders, type Senders } from "./src/features/trace-export/use-case.js"
import { httpLangfuseApi } from "./src/shared/langfuse-api.js"
import { readCredentials, readSettings, sessionUrl, traceUrl } from "./src/shared/settings.js"
import { statusStore, type ConnectionStatus } from "./src/shared/status.js"
import { createTracker } from "./src/shared/turns.js"

export default Plugin.define({
  id: "opencode.langfuse",
  effect: Effect.fn("Langfuse.plugin")(function* (ctx) {
    const settings = readSettings(ctx.options, process.env)
    const credentials = readCredentials(process.env)
    const off = !settings.ok
      ? `Invalid plugin options. ${settings.errors.join("; ")}`
      : credentials === undefined
        ? "Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces."
        : undefined
    const status = statusStore(
      off === undefined ? { state: "connecting" } : ({ state: "disabled", reason: off } satisfies ConnectionStatus),
    )
    const tracker = createTracker(sharedIds(shared("opencode.langfuse.ids", () => new Map<string, string>())))
    const summaries = createSummaries(Date.now())
    const delivery: { exporter?: Pick<Exporter, "stats"> } = {}
    const past: { read?: History["read"] } = {}
    const feedback: { current?: Feedback } = {}

    // The screens can always ask, so they can say why the plugin is off instead of showing nothing.
    const rpc = yield* ctx.rpc
      .register(
        Definition,
        summaryHandlers({
          summary: summaries.get,
          active: tracker.current,
          // Only while connected, so a screen is never held up waiting for a Langfuse that cannot be reached.
          history: (sessionID) =>
            status.current().state === "connected" && past.read !== undefined
              ? past.read(sessionID)
              : Effect.succeed(undefined),
          connection: status.current,
          settings: settings.ok ? settings.settings : undefined,
          delivery: () => delivery.exporter?.stats(),
          links: () => {
            const connection = status.current()
            if (!settings.ok || connection.state !== "connected") return undefined
            return {
              trace: (traceId) => traceUrl(settings.settings, { projectId: connection.projectId, traceId }),
              session: (sessionId) => sessionUrl(settings.settings, { projectId: connection.projectId, sessionId }),
            }
          },
          rate: (traceId, rating) =>
            status.current().state === "connected" && feedback.current !== undefined
              ? feedback.current.rate(traceId, rating)
              : Effect.succeed("Langfuse is not connected, so the rating was not sent."),
          ratingOf: (traceId) => feedback.current?.ratingOf(traceId),
          now: Date.now,
        }),
      )
      .pipe(Effect.orDie)

    // Registered before the plugin stops when it is off, so `/compliance` can tell off from not installed.
    yield* ctx.rpc
      .register(complianceDefinition("opencode.langfuse.compliance"), {
        status: () => Effect.sync(() => langfuseStatus(settings.ok ? settings.settings : undefined, off)),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("could not offer the compliance status", { cause })))

    if (off !== undefined || !settings.ok || credentials === undefined) {
      yield* Effect.logInfo(`Langfuse plugin is installed but off. ${off ?? ""}`)
      return
    }

    const api = httpLangfuseApi({ settings: settings.settings, credentials })
    const residency = residencyWarning(settings.settings.host, settings.settings.captureContent)
    if (residency !== undefined) yield* Effect.logWarning(`Langfuse: ${residency}`)
    feedback.current = createFeedback({ api, maxRatings: 500 })
    past.read = createHistory({ api, now: Date.now, ttlMs: 30_000, maxSessions: 50 }).read
    // Startup must not wait for the network, so the check runs in the plugin's scope. Closing the scope stops it.
    yield* monitorConnection({ api, status, interval: "30 seconds" }).pipe(Effect.forkScoped)

    const exporter = yield* startExporter({
      sink: httpTraceSink({ settings: settings.settings, credentials }),
      release: ctx.app.version,
      interval: "2 seconds",
      backoffMax: "60 seconds",
      maxBatchSpans: 200,
      // Roughly the last hundred turns, if Langfuse stays unreachable.
      maxQueuedSpans: 5_000,
      shutdownTimeout: "5 seconds",
      now: Date.now,
    })
    const senders = joinSenders(
      shared("opencode.langfuse.senders", (): Senders => ({ copies: [], exporters: new Map() })),
      Symbol("langfuse"),
      exporter,
    )
    delivery.exporter = senders
    const publisher = yield* startPublisher({
      emit: (sessionID) => rpc.events.emit("changed", { sessionID }).pipe(Effect.ignore),
      interval: defaultInterval,
    })

    if (settings.settings.eraseWithSession) yield* eraseDeletedSessions(ctx, api, exporter)

    const context = { environment: settings.settings.environment, release: ctx.app.version }
    // Added after the exporter, so on close it runs first: turns still running are queued as interrupted, and the
    // exporter's last flush then sends them.
    yield* Effect.addFinalizer(() => closeOpenTurns({ tracker, exporter: senders, context, now: Date.now }))
    // Runs before the line above: a copy that stops while others carry on leaves its running turns to them.
    yield* Effect.addFinalizer(() => Effect.sync(senders.leave))
    yield* exportTraces({
      subscribe: () =>
        ctx.event.subscribe({ types: eventTypesFor(settings.settings.captureContent) }).pipe(
          Stream.flatMap((event) =>
            Stream.fromIterable(
              toTraceEvents(event, {
                captureContent: settings.settings.captureContent,
                maxChars: settings.settings.contentMaxChars,
              }),
            ),
          ),
        ),
      tracker,
      exporter: senders,
      context,
      retryDelay: "5 seconds",
      observe: (event, finished) => observe({ summaries, tracker, publisher }, event, finished),
    }).pipe(Effect.forkScoped)
  }),
})

/**
 * Deleting an OpenCode session deletes its traces in Langfuse, for erasure under GDPR Article 17. Every copy of the
 * plugin, one per open project, drops the session's turns from its own queue and records the erasure in the plugin's
 * storage, so it survives a restart and an unreachable Langfuse. One copy, chosen through the global object the copies
 * share, carries the erasures out.
 */
const eraseDeletedSessions = Effect.fn("Langfuse.eraseDeletedSessions")(function* (
  ctx: Plugin.Context,
  api: Parameters<typeof processErasures>[1],
  exporter: Exporter,
) {
  const store: ErasureStore = {
    get: (key) => ctx.storage.get(key),
    set: (key, value) => ctx.storage.set(key, value),
    remove: (key) => ctx.storage.remove(key),
    keys: (prefix) =>
      Effect.gen(function* () {
        const keys: string[] = []
        for (let after: string | undefined; ; ) {
          const page = yield* ctx.storage.scan({ prefix, limit: 200, ...(after === undefined ? {} : { after }) })
          keys.push(...page.entries.map((entry) => entry.key))
          if (page.next === undefined) return keys
          after = page.next
        }
      }),
  }
  yield* ctx.event.subscribe({ types: ["session.deleted"] }).pipe(
    Stream.runForEach((event) =>
      event.type === "session.deleted"
        ? Effect.gen(function* () {
            yield* exporter.discard(event.data.sessionID)
            yield* requestErasure(store, event.data.sessionID, yield* Clock.currentTimeMillis)
          })
        : Effect.void,
    ),
    Effect.catchCause((cause) => Effect.logError("Langfuse: could not record a session to erase", { cause })),
    Effect.forkScoped,
  )

  const key = Symbol.for("opencode.langfuse.erasure")
  const shared = globalThis as typeof globalThis & { [key: symbol]: { owner?: symbol } | undefined }
  const slot = (shared[key] ??= {})
  const self = Symbol("erasure")
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (slot.owner === self) slot.owner = undefined
    }),
  )
  yield* Effect.gen(function* () {
    slot.owner ??= self
    if (slot.owner !== self) return
    const report = yield* processErasures(store, api, yield* Clock.currentTimeMillis)
    for (const sessionID of report.completed)
      yield* Effect.logInfo(`Langfuse: erased the traces of deleted session ${sessionID}`)
    if (report.failed.length > 0)
      yield* Effect.logWarning(
        `Langfuse: could not erase ${report.failed.length} deleted sessions yet; retrying: ${report.failed[0]?.reason}`,
      )
    if (report.abandoned.length > 0)
      yield* Effect.logError("Langfuse: gave up erasing deleted sessions after 30 days; delete their traces by hand", {
        sessions: report.abandoned,
      })
  }).pipe(
    Effect.catchCause((cause) => Effect.logError("Langfuse: could not erase deleted sessions", { cause })),
    Effect.repeat(Schedule.spaced("1 minute")),
    Effect.forkScoped,
  )
})

/** A value every copy of the plugin in this process shares, through the global object they all see. */
function shared<A>(name: string, make: () => A): A {
  const key = Symbol.for(name)
  const slots = globalThis as typeof globalThis & { [key: symbol]: unknown }
  if (!(key in slots)) slots[key] = make()
  // SAFETY: only this function writes the slot, and each name is used with one type.
  // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
  return slots[key] as A
}
