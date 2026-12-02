import { Plugin } from "@opencode/plugin/effect"
import type { SessionRequest } from "@opencode/plugin/effect/session"
import { Clock, DateTime, Effect, Schedule } from "effect"
import { screenToolResults } from "./src/features/injection/screen.js"
import { removeExpired, type SessionStore } from "./src/features/retention/use-case.js"
import { describeCounts, maskDeep, Placeholders } from "./src/features/pii/mask.js"
import { dataProtectionStatus } from "./src/features/compliance/status.js"
import { complianceDefinition, fingerprint } from "./src/shared/compliance.js"
import { readSettings } from "./src/shared/settings.js"

export default Plugin.define({
  id: "opencode.data-protection",
  effect: Effect.fn("DataProtection.plugin")(function* (ctx) {
    const result = yield* Effect.promise(() => readSettings(process.env, process.platform))
    const sha256 = result.status === "off" ? undefined : yield* Effect.promise(() => fingerprint(result.path))
    // Registered first, so `/compliance` can tell a plugin that is off from one that is not installed.
    yield* ctx.rpc
      .register(complianceDefinition("opencode.data-protection.compliance"), {
        status: () => Effect.sync(() => dataProtectionStatus(result, sha256)),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("could not offer the compliance status", { cause })))
    if (result.status === "off") return
    if (result.warning)
      yield* Effect.logError(
        `data protection settings ${result.path} are invalid, so the defaults apply: ${result.warning}`,
      )
    const pii = result.settings.pii
    const injection = result.settings.injection
    if (result.settings.retention) yield* startRetention(ctx.session, result.settings.retention.sessionDays)
    if (pii.mode === "off" && injection.mode === "off") return
    yield* Effect.logInfo(
      `data protection: personal data ${pii.mode} (${pii.detectors.join(", ")}), injected instructions ${injection.mode}`,
    )

    // Every request to a model: turns, compaction summaries, titles and the generate requests features make. The
    // session keeps what was typed and what tools returned; only what the provider receives changes.
    const inspect = (kind: string) => (request: SessionRequest) =>
      Effect.gen(function* () {
        const target = `a ${kind} request to ${request.model.providerID}/${request.model.id}`
        // Instructions are screened first, on the text as the tool returned it; personal data is masked after.
        const screened = screenToolResults(request.messages, injection.mode)
        for (const item of screened.flagged)
          yield* Effect.logWarning(
            `${target}: output of the ${item.tool} tool looks like instructions to an AI (${item.signals.join(", ")}); ${outcome[injection.mode]}`,
          )
        request.messages = [...screened.messages]
        if (pii.mode === "off") return
        const placeholders = new Placeholders()
        const system = maskDeep(request.system, pii.detectors, placeholders)
        const messages = maskDeep(request.messages, pii.detectors, placeholders)
        const found = describeCounts(placeholders.counts)
        if (!found) return
        if (pii.mode === "warn") {
          yield* Effect.logWarning(`${target} contains personal data, sent unchanged: ${found}`)
          return
        }
        request.system = system
        request.messages = messages
        yield* Effect.logInfo(`masked personal data in ${target}: ${found}`)
      })
    yield* ctx.session.hook("context", inspect("model"))
    yield* ctx.session.hook("compaction", inspect("compaction"))
    yield* ctx.session.hook("title", inspect("title"))
    yield* ctx.session.hook("generate", inspect("generate"))
  }),
})

/**
 * Removes sessions inactive for longer than `days`, at start-up and then daily. OpenCode runs one copy of the plugin
 * per open project folder, and the copies share nothing but the global object, so a slot there lets one copy prune.
 */
const startRetention = Effect.fn("DataProtection.startRetention")(function* (
  sessions: Plugin.Context["session"],
  days: number,
) {
  const key = Symbol.for("opencode.data-protection.retention")
  const shared = globalThis as typeof globalThis & { [key: symbol]: { owner?: symbol } | undefined }
  const slot = (shared[key] ??= {})
  const self = Symbol("retention")
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (slot.owner === self) slot.owner = undefined
    }),
  )
  type Listed = Effect.Success<ReturnType<typeof sessions.list>>
  const store: SessionStore<Listed["data"][number]["id"], NonNullable<Listed["cursor"]["next"]>> = {
    page: (cursor) =>
      sessions.list({ parentID: null, limit: 200, ...(cursor === undefined ? {} : { cursor }) }).pipe(
        Effect.map((page) => ({
          sessions: page.data.map((session) => ({
            id: session.id,
            updated: DateTime.toEpochMillis(session.time.updated),
          })),
          ...(page.cursor.next === undefined ? {} : { next: page.cursor.next }),
        })),
        Effect.mapError((cause) => new Error(`could not list sessions: ${String(cause)}`)),
      ),
    remove: (id) => sessions.remove({ sessionID: id }).pipe(Effect.mapError((cause) => new Error(String(cause)))),
  }
  yield* Effect.logInfo(`data protection removes sessions inactive for more than ${days} days`)
  yield* Effect.gen(function* () {
    slot.owner ??= self
    if (slot.owner !== self) return
    const result = yield* removeExpired(store, yield* Clock.currentTimeMillis, days)
    if (result.removed > 0)
      yield* Effect.logInfo(`removed ${result.removed} sessions inactive for more than ${days} days`)
    if (result.failed.length > 0)
      yield* Effect.logWarning(`could not remove ${result.failed.length} expired sessions`, { sessions: result.failed })
  }).pipe(
    Effect.catchCause((cause) => Effect.logError("could not apply session retention", { cause })),
    Effect.repeat(Schedule.spaced("1 day")),
    Effect.forkScoped({ startImmediately: true }),
  )
})

const outcome = { fence: "fenced as data", block: "withheld", warn: "sent unchanged", off: "" } as const
