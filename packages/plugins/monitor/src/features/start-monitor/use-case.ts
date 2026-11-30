import { Tool } from "@opencode/plugin/effect"
import { Deferred, Duration, Effect, Option, type Scope } from "effect"
import type { MonitorRegistry } from "../../shared/registry.js"
import { compileRules, formatEvent, initial, scan, type Progress, type Rules, type StopReason } from "./domain.js"
import type { Notifier, OutputSource, SessionID, ShellExits } from "./ports.js"

export interface MonitorPorts {
  readonly source: OutputSource
  readonly notifier: Notifier
  readonly exits: ShellExits
  readonly registry: MonitorRegistry
  /** Monitors outlive the tool call that starts them, so they run in the plugin's scope. */
  readonly scope: Scope.Scope
  readonly newID: () => string
  /** How often the output file is read. Matches found in one read are reported as one event. */
  readonly interval: Duration.Input
}

export interface MonitorRequest {
  readonly sessionID: SessionID
  readonly shellID: string
  readonly outputPath: string
  readonly pattern: string
  readonly until?: string
  readonly maxEvents?: number
  readonly timeoutSeconds?: number
}

export const startMonitor = Effect.fn("Monitor.start")(function* (ports: MonitorPorts, request: MonitorRequest) {
  const compiled = compileRules(request)
  if (!compiled.ok) return yield* new Tool.Error({ message: compiled.message })
  const id = ports.newID()
  const fiber = yield* watch(ports, id, request, compiled.rules).pipe(
    Effect.ensuring(Effect.sync(() => ports.registry.remove(id))),
    Effect.forkIn(ports.scope),
  )
  ports.registry.add(id, { sessionID: request.sessionID, fiber })
  return { monitorID: id, rules: compiled.rules }
})

const watch = Effect.fnUntraced(function* (ports: MonitorPorts, id: string, request: MonitorRequest, rules: Rules) {
  const exited = yield* Deferred.make<void>()
  yield* ports.exits.wait(request.shellID).pipe(Effect.andThen(Deferred.succeed(exited, undefined)), Effect.forkChild)

  const event = (lines: ReadonlyArray<string>, stop?: StopReason) =>
    formatEvent({
      monitorID: id,
      shellID: request.shellID,
      pattern: request.pattern,
      lines,
      maxEvents: rules.maxEvents,
      ...(stop === undefined ? {} : { stop }),
    })

  const loop = (progress: Progress, offset: number): Effect.Effect<StopReason, Tool.Error> =>
    Effect.gen(function* () {
      // Checked before reading, so the read after an exit still picks up the command's last lines.
      const final = yield* Deferred.isDone(exited)
      const chunk = yield* ports.source.read(request.outputPath, offset)
      const scanned = scan(progress, chunk.text, rules, final)
      const stop = scanned.stop ?? (final ? "exited" : undefined)
      if (scanned.matched.length > 0)
        yield* ports.notifier.notify(request.sessionID, event(scanned.matched, stop), { resume: true })
      if (stop !== undefined) return stop
      yield* Effect.sleep(ports.interval)
      return yield* loop(scanned.progress, chunk.offset)
    })

  const result = yield* loop(initial, 0).pipe(
    Effect.timeoutOption(Duration.seconds(rules.timeoutSeconds)),
    Effect.catch(() => Effect.succeed(Option.some<StopReason>("unreadable"))),
  )
  // A timeout or an unreadable file is not urgent, so it waits for the session's next wake instead of starting one.
  // An exit needs no notice of its own: the background shell already reports it.
  const quiet = Option.isNone(result) ? "timeout" : result.value === "unreadable" ? "unreadable" : undefined
  if (quiet !== undefined) yield* ports.notifier.notify(request.sessionID, event([], quiet), { resume: false })
})
