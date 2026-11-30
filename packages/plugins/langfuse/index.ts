import { Plugin } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import { Definition } from "./src/rpc.js"
import { monitorConnection } from "./src/features/connection/use-case.js"
import { summaryHandlers } from "./src/features/summary/handlers.js"
import { createFeedback, type Feedback } from "./src/features/feedback/use-case.js"
import { createHistory, type History } from "./src/features/history/use-case.js"
import { createSummaries } from "./src/features/summary/domain.js"
import { defaultInterval, startPublisher } from "./src/features/summary/publisher.js"
import { observe } from "./src/features/summary/use-case.js"
import { httpTraceSink, randomIds } from "./src/features/trace-export/adapters.js"
import { eventTypesFor, toTraceEvents } from "./src/features/trace-export/events.js"
import { startExporter, type Exporter } from "./src/features/trace-export/exporter.js"
import { closeOpenTurns, exportTraces } from "./src/features/trace-export/use-case.js"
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
    const tracker = createTracker(randomIds)
    const summaries = createSummaries(Date.now())
    const delivery: { exporter?: Exporter } = {}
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

    if (off !== undefined || !settings.ok || credentials === undefined) {
      yield* Effect.logInfo(`Langfuse plugin is installed but off. ${off ?? ""}`)
      return
    }

    const api = httpLangfuseApi({ settings: settings.settings, credentials })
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
    delivery.exporter = exporter
    const publisher = yield* startPublisher({
      emit: (sessionID) => rpc.events.emit("changed", { sessionID }).pipe(Effect.ignore),
      interval: defaultInterval,
    })

    const context = { environment: settings.settings.environment, release: ctx.app.version }
    // Added after the exporter, so on close it runs first: turns still running are queued as interrupted, and the
    // exporter's last flush then sends them.
    yield* Effect.addFinalizer(() => closeOpenTurns({ tracker, exporter, context, now: Date.now }))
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
      exporter,
      context,
      retryDelay: "5 seconds",
      observe: (event, finished) => observe({ summaries, tracker, publisher }, event, finished),
    }).pipe(Effect.forkScoped)
  }),
})
