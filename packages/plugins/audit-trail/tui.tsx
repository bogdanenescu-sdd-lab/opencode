import { Plugin } from "@opencode/plugin/tui"
import { Effect, Result } from "effect"
import { verifyRecord } from "./src/features/verify/use-case.js"
import { readSettings } from "./src/shared/settings.js"

// The check runs where the terminal UI runs and reads the same settings file as the server, so it finds the folder the
// record is written to. It only reads.
export default Plugin.define({
  id: "opencode.audit-trail",
  setup(context) {
    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "audit-trail.verify",
              title: "Verify the audit trail",
              description:
                "Check every line of the audit record against its hash, and that no file was removed by hand",
              group: "Session",
              slash: { name: "audit-verify" },
              palette: true,
              run() {
                void check().then((toast) => context.ui.toast.show(toast))
              },
            },
          ],
        }))
        return null
      },
    })
  },
})

async function check() {
  const result = await readSettings(process.env, process.platform)
  if (result.status === "off")
    return { message: "The audit trail is off: no audit-trail.jsonc is installed.", variant: "info" as const }
  const report = await Effect.runPromise(Effect.result(verifyRecord(result.settings.directory)))
  if (Result.isFailure(report))
    return { message: `Could not read the audit trail: ${report.failure.message}`, variant: "error" as const }
  const { files, entries, problems } = report.success
  if (problems.length === 0)
    return {
      title: "Audit trail intact",
      message: `${entries} entries in ${files} files, in ${result.settings.directory}`,
      variant: "success" as const,
    }
  return {
    title: `Audit trail broken in ${problems.length} place${problems.length === 1 ? "" : "s"}`,
    message: problems.slice(0, 3).join("\n") + (problems.length > 3 ? `\n… and ${problems.length - 3} more` : ""),
    variant: "error" as const,
    duration: 30_000,
  }
}
