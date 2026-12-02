import os from "os"
import path from "path"
import { Plugin } from "@opencode/plugin/tui"
import { Effect, Result } from "effect"
import { clientArchive, writeExport } from "./src/features/gdpr/adapters.js"
import { exportFileName, outermost, withDescendants, type Scope } from "./src/features/gdpr/domain.js"
import { eraseSessions, exportSessions, selectSessions } from "./src/features/gdpr/use-case.js"
import { readSettings } from "./src/shared/settings.js"

// The requests a person can make of the data kept about them: a copy (GDPR Articles 15 and 20) and erasure (Article
// 17). They run where the terminal UI runs, through the same client it uses, and only when an administrator installed
// the data protection settings. The term a search uses is someone's personal data, so it is never logged.
export default Plugin.define({
  id: "opencode.data-protection",
  setup(context) {
    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "data-protection.export",
              title: "Export personal data",
              description:
                "Save everything stored of this session, every session, or the sessions that mention someone",
              group: "Session",
              slash: { name: "gdpr-export" },
              palette: true,
              run() {
                void exportFlow(context).catch((cause) => failed(context, "export", cause))
              },
            },
            {
              id: "data-protection.erase",
              title: "Erase personal data",
              description: "Remove this session, every session, or the sessions that mention someone",
              group: "Session",
              slash: { name: "gdpr-erase" },
              palette: true,
              run() {
                void eraseFlow(context).catch((cause) => failed(context, "erasure", cause))
              },
            },
          ],
        }))
        return null
      },
    })
  },
})

type Context = Plugin.Context

async function exportFlow(context: Context) {
  const scope = await chooseScope(context, "export")
  if (!scope) return
  const directory = await context.ui.dialog.prompt({
    title: "Save the export in",
    description: "The file holds everything said in the sessions; only you can read it.",
    value: path.join(os.homedir(), "Downloads"),
  })
  if (!directory?.trim()) return
  context.ui.toast.show({ message: "Collecting the sessions…", variant: "info" })
  const now = new Date()
  const bundle = await run(exportSessions(clientArchive(context.client), scope, now))
  if (bundle.sessions.length === 0) {
    context.ui.toast.show({ message: "No session matches, so nothing was exported.", variant: "info" })
    return
  }
  const file = await writeExport(directory.trim(), exportFileName(now), bundle)
  context.ui.toast.show({
    title: "Personal data exported",
    message: `${bundle.sessions.length} session${plural(bundle.sessions.length)} saved to ${file}`,
    variant: "success",
    duration: 15_000,
  })
}

async function eraseFlow(context: Context) {
  const scope = await chooseScope(context, "erase")
  if (!scope) return
  const archive = clientArchive(context.client)
  if (scope.kind === "mentioning") context.ui.toast.show({ message: "Searching every session…", variant: "info" })
  const found = await run(selectSessions(archive, scope))
  const targets = outermost(found.sessions, found.selected)
  if (targets.length === 0) {
    context.ui.toast.show({ message: "No session matches, so nothing was erased.", variant: "info" })
    return
  }
  const titles = new Map(found.sessions.map((session) => [session.id, session.title]))
  const listed = targets.slice(0, 5).map((id) => `• ${titles.get(id) || id}`)
  const confirmed = await context.ui.dialog.confirm({
    title: `Erase ${targets.length} session${plural(targets.length)}?`,
    message: [
      ...listed,
      ...(targets.length > listed.length ? [`… and ${targets.length - listed.length} more`] : []),
      "",
      "Their messages, tool output and subagent sessions are removed. This cannot be undone.",
    ].join("\n"),
    label: { confirm: "Erase", cancel: "Keep" },
  })
  if (!confirmed) return
  // Enter alone confirms the dialog above, so removing everything also asks for the number to be typed.
  if (scope.kind === "all") {
    const typed = await context.ui.dialog.prompt({
      title: "Erase every session",
      description: `Type ${targets.length} to remove ${targets.length === 1 ? "the only session" : `all ${targets.length} sessions`} on this computer.`,
    })
    if (typed?.trim() !== String(targets.length)) {
      context.ui.toast.show({ message: "Nothing was erased.", variant: "info" })
      return
    }
  }
  // Leave a session before it disappears from under the screen showing it.
  const route = context.ui.router.current()
  const erased = new Set(targets.flatMap((id) => withDescendants(found.sessions, id)))
  if (route.type === "session" && erased.has(route.sessionID)) context.ui.router.navigate({ type: "home" })
  const result = await run(eraseSessions(archive, found.sessions, targets))
  context.ui.toast.show(
    result.failed.length === 0
      ? {
          title: "Personal data erased",
          message: `${result.removed} session${plural(result.removed)} removed`,
          variant: "success",
        }
      : {
          title: "Erasure incomplete",
          message: `${result.removed} removed; ${result.failed.length} could not be: ${result.failed.join(", ")}`,
          variant: "warning",
          duration: 30_000,
        },
  )
}

/** Which sessions: the open one, every one, or those that mention a term the person types. */
async function chooseScope(context: Context, action: "export" | "erase") {
  const settings = await readSettings(process.env, process.platform)
  if (settings.status === "off") {
    context.ui.toast.show({
      message: "Data protection is off: no data-protection.jsonc is installed.",
      variant: "info",
    })
    return undefined
  }
  const route = context.ui.router.current()
  const verb = action === "export" ? "Export" : "Erase"
  const kind = await context.ui.dialog.select<Scope["kind"]>({
    title: `${verb} personal data`,
    options: [
      ...(route.type === "session"
        ? [{ title: "This session", description: "With its subagent sessions", value: "session" as const }]
        : []),
      {
        title: "Sessions that mention someone",
        description: "A name, email address or other identifier, searched in every session",
        value: "mentioning",
      },
      { title: "Every session", description: "In every project on this computer", value: "all" },
    ],
  })
  if (kind === undefined) return undefined
  if (kind === "all") return { kind } as const
  if (kind === "session") return route.type === "session" ? ({ kind, id: route.sessionID } as const) : undefined
  const term = await context.ui.dialog.prompt({
    title: "Sessions that mention",
    description: "Matched in any text, ignoring case. It is not logged.",
    placeholder: "jane.doe@example.com",
  })
  return term?.trim() ? ({ kind, term: term.trim() } as const) : undefined
}

async function run<A>(effect: Effect.Effect<A, Error>) {
  const result = await Effect.runPromise(Effect.result(effect))
  if (Result.isFailure(result)) throw result.failure
  return result.success
}

function failed(context: Context, what: string, cause: unknown) {
  context.ui.toast.show({
    title: `The ${what} did not finish`,
    message: cause instanceof Error ? cause.message : String(cause),
    variant: "error",
    duration: 30_000,
  })
}

const plural = (count: number) => (count === 1 ? "" : "s")
