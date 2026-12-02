import { Plugin } from "@opencode/plugin/effect"
import { Clock, Effect, Schedule, Semaphore, Stream } from "effect"
import { azureManagement } from "./src/features/azure/adapters.js"
import type { AzureLookup } from "./src/features/azure/domain.js"
import { watchAzure } from "./src/features/azure/watch.js"
import { flagReason } from "./src/features/egress/domain.js"
import { noteRequest, pruneDays, recentRows, type EgressStore } from "./src/features/egress/use-case.js"
import { residencyStatus } from "./src/features/compliance/status.js"
import {
  azureResources,
  describe,
  evaluate,
  providerProblem,
  type Hidden,
  type ProviderInput,
} from "./src/features/guard/domain.js"
import { requestToken } from "./src/features/identity/adapters.js"
import { requestScope, scopes, selectSource } from "./src/features/identity/domain.js"
import { tokenCache } from "./src/features/identity/use-case.js"
import { complianceDefinition, fingerprint } from "./src/shared/compliance.js"
import { readPolicy } from "./src/shared/policy.js"

/** How many days of the egress record a compliance report sums. */
const reportDays = 30

export default Plugin.define({
  id: "opencode.eu-residency",
  effect: Effect.fn("EuResidency.plugin")(function* (ctx) {
    // Entra ID sign-in for Azure: the plugin's own Resource Manager reads, and with OPENCODE_AZURE_IDENTITY set, the
    // Azure provider's model requests instead of an API key.
    const identity = selectSource(process.env)
    if (!identity.ok) yield* Effect.logError(`Azure sign-in is off: ${identity.error}`)
    const token = identity.ok
      ? tokenCache(identity.source, (source, scope) => requestToken(source, scope, { timeoutMs: 20_000 }))
      : () => Effect.fail(new Error(identity.ok ? "" : identity.error))
    if (identity.ok && identity.signsRequests) {
      yield* Effect.logInfo(`signing Azure model requests with ${identity.source.kind} identity`)
      // OpenCode offers Azure once it has a key; with a managed or workload identity there is none to give it.
      yield* ctx.provider.transform((providers) => {
        if (providers.get("azure") === undefined) return
        providers.update("azure", (provider) => {
          provider.activation = "enabled"
        })
      })
      const sign = (url: string, headers: Headers) =>
        token(requestScope(url)).pipe(
          Effect.map((value) => {
            headers.delete("api-key")
            headers.delete("x-api-key")
            headers.set("authorization", `Bearer ${value}`)
          }),
          // Without a token the request goes out unsigned and Azure refuses it, which says more than failing here.
          Effect.catch((cause) => Effect.logError("could not get an Azure token for a model request", { cause })),
        )
      yield* ctx.session.hook("http.request", (event) => sign(event.request.url, event.request.headers), {
        providerID: "azure",
      })
      yield* ctx.session.hook(
        "experimental.ws.handshake",
        (event) =>
          Effect.gen(function* () {
            const headers = new Headers(event.headers)
            yield* sign(event.url, headers)
            event.headers = Object.fromEntries(headers.entries())
          }),
        { providerID: "azure" },
      )
    }

    // Where each model request really went, per day, kept about six months: the record of where data was sent.
    const store: EgressStore = {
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
    const result = yield* Effect.promise(() => readPolicy(process.env, process.platform))
    const sha256 = result.status === "off" ? undefined : yield* Effect.promise(() => fingerprint(result.path))
    // Azure deployments are read from Azure Resource Manager in the background; until then that provider is hidden.
    const azure = new Map<string, AzureLookup>()
    const lookup = (resource: string) => azure.get(resource)
    const seen: { providers: readonly ProviderInput[]; hidden: readonly Hidden[] } = { providers: [], hidden: [] }
    // Registered first, so `/compliance` can tell a plugin that is off from one that is not installed.
    yield* ctx.rpc
      .register(complianceDefinition("opencode.eu-residency.compliance"), {
        status: () =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            const egress = yield* recentRows(store, now, reportDays)
            return residencyStatus({ result, sha256, ...seen, azure: lookup, egress, egressDays: reportDays })
          }),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("could not offer the compliance status", { cause })))
    if (result.status === "off") return
    if (result.status === "invalid")
      yield* Effect.logError(`EU residency policy ${result.path} is invalid, so every model is hidden: ${result.error}`)
    else yield* Effect.logInfo(`EU residency policy ${result.path} is in force`)

    const context = yield* Effect.context()
    const runSync = Effect.runSyncWith(context)
    const runFork = Effect.runForkWith(context)
    const scope = yield* Effect.scope
    const azurePorts = azureManagement({ timeoutMs: 20_000, token: () => token(scopes.management) })
    const watch = (resources: readonly string[]) => {
      for (const resource of resources) {
        if (azure.has(resource)) continue
        azure.set(resource, { status: "pending" })
        // Forked into the plugin's scope, so unloading the plugin stops it.
        runFork(
          watchAzure({ resource, ports: azurePorts, lookups: azure, changed: ctx.provider.reload() }).pipe(
            Effect.forkIn(scope, { startImmediately: true }),
          ),
        )
      }
    }

    // A provider removed here has nothing left for the models in a user's own config to attach to; they are applied
    // after every plugin's model transform and would otherwise bring back a model hidden below.
    yield* ctx.provider.transform((providers) => {
      const records = providers
        .list()
        .map((record) => ({ id: record.provider.id, settings: record.provider.settings ?? {} }))
      if (result.status === "on") watch(azureResources(result.policy, records))
      for (const record of records)
        if (result.status !== "on" || providerProblem(result.policy, record, lookup) !== undefined)
          providers.remove(record.id)
    })

    const reported = { hidden: "", kept: "" }
    const hiddenModels: { list: readonly Hidden[] } = { list: [] }
    // Models are built from the finished provider list, after every plugin's provider transform, so this also sees
    // providers that plugins loaded after this one added, and hides single models a rule rejects.
    yield* ctx.model.transform((models) => {
      // Only providers with models to offer; the catalogue's unconfigured templates have none.
      const providers: ProviderInput[] = models.provider.list().flatMap((record) => {
        const offered = models.list(record.provider.id)
        if (offered.length === 0) return []
        return [
          {
            id: record.provider.id,
            settings: record.provider.settings ?? {},
            models: offered.map((model) => ({ id: model.id, modelID: model.modelID ?? model.id })),
          },
        ]
      })
      if (result.status === "on") watch(azureResources(result.policy, providers))
      const hidden: readonly Hidden[] =
        result.status === "on"
          ? evaluate(result.policy, providers, lookup).hidden
          : providers.map((provider) => ({ providerID: provider.id, reason: "the EU residency policy is invalid" }))
      for (const item of hidden) {
        if (item.modelID !== undefined) {
          models.remove(item.providerID, item.modelID)
          continue
        }
        for (const model of models.list(item.providerID)) models.remove(item.providerID, model.id)
      }
      hiddenModels.list = hidden
      seen.providers = providers
      seen.hidden = hidden
      const summary = describe(hidden)
      if (summary === reported.hidden) return
      reported.hidden = summary
      if (summary) runSync(Effect.logWarning(`EU residency policy hides ${summary}`))
    })

    const writing = yield* Semaphore.make(1)
    yield* ctx.session.hook("http.request", (event) =>
      Effect.gen(function* () {
        const providerID = event.model.providerID
        const modelID = event.model.id
        const host = new URL(event.request.url).host
        const flagged = flagReason(hiddenModels.list, providerID, modelID)
        if (flagged !== undefined)
          yield* Effect.logError(
            `a request to ${providerID}/${modelID} went to ${host} although the EU residency policy hides it: ${flagged}`,
          )
        const at = yield* Clock.currentTimeMillis
        yield* writing.withPermit(
          noteRequest(store, { providerID, modelID, host, at, ...(flagged ? { flagged } : {}) }),
        )
      }).pipe(
        // The record must never stop a request.
        Effect.catchCause((cause) => Effect.logWarning("could not record a model request", { cause })),
      ),
    )
    yield* Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => writing.withPermit(pruneDays(store, now))),
      Effect.repeat(Schedule.spaced("1 day")),
      Effect.catchCause((cause) => Effect.logWarning("could not prune the egress record", { cause })),
      Effect.forkScoped({ startImmediately: true }),
    )

    // A model defined in the user's own config is applied after this plugin and can come back. Say so plainly,
    // naming it, so an administrator removes it from that config.
    yield* ctx.event.subscribe({ types: ["model.updated"] }).pipe(
      Stream.runForEach(() =>
        Effect.gen(function* () {
          const offered = (yield* ctx.model.list()).data
          const kept = describe(
            offered.flatMap((model) => {
              const item = hiddenModels.list.find(
                (hidden) =>
                  hidden.providerID === model.providerID &&
                  (hidden.modelID === undefined || hidden.modelID === model.id),
              )
              return item ? [{ ...item, modelID: model.id }] : []
            }),
          )
          if (kept === reported.kept) return
          reported.kept = kept
          if (kept)
            yield* Effect.logError(
              `EU residency policy cannot hide models defined in OpenCode's config; remove them there: ${kept}`,
            )
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
