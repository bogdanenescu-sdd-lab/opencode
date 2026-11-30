import { Plugin } from "@opencode/plugin/effect"
import { Effect, Stream } from "effect"
import { monitorConnection } from "./src/features/connection/use-case.js"
import { httpTraceSink, randomIds } from "./src/features/trace-export/adapters.js"
import { createTracker } from "./src/features/trace-export/domain.js"
import { eventTypesFor, toTraceEvents } from "./src/features/trace-export/events.js"
import { startExporter } from "./src/features/trace-export/exporter.js"
import { closeOpenTurns, exportTraces } from "./src/features/trace-export/use-case.js"
import { httpLangfuseApi } from "./src/shared/langfuse-api.js"
import { readCredentials, readSettings } from "./src/shared/settings.js"
import { statusStore } from "./src/shared/status.js"

export default Plugin.define({
  id: "opencode.langfuse",
  effect: Effect.fn("Langfuse.plugin")(function* (ctx) {
    const settings = readSettings(ctx.options, process.env)
    if (!settings.ok) {
      yield* Effect.logWarning(`Langfuse plugin is off. ${settings.errors.join("; ")}`)
      return
    }
    const credentials = readCredentials(process.env)
    if (credentials === undefined) {
      yield* Effect.logInfo(
        "Langfuse plugin is installed but off: set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY to send traces.",
      )
      return
    }
    const status = statusStore({ state: "connecting" })
    const api = httpLangfuseApi({ settings: settings.settings, credentials })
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
    const tracker = createTracker(randomIds)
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
    }).pipe(Effect.forkScoped)
  }),
})
