import { mkdir, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import type { Plugin } from "@opencode/plugin/tui"
import { complianceDefinition } from "../../shared/compliance.js"
import { readSettings } from "../../shared/settings.js"
import { readRecord } from "../notice/adapters.js"
import { isAcknowledged, noticeVersion } from "../notice/domain.js"
import { controls, type Availability, type ReportInput } from "./report.js"

/**
 * Asks OpenCode, where this terminal UI is, what each EU compliance control is doing. A plugin's state comes from the
 * plugin list first, so one that isn't installed or failed to load is never mistaken for one that is off.
 */
export async function collect(context: Plugin.Context): Promise<ReportInput> {
  const location = context.location
  const options = location === undefined ? undefined : { location }
  const plugins = (await context.client.plugin.list(options ?? {})).data
  const entries = await Promise.all(
    controls.map(async (control) => {
      const info = plugins.find((plugin) => plugin.id === control.plugin)
      const availability: Availability =
        info === undefined
          ? { kind: "not installed" }
          : info.state.status === "failed"
            ? { kind: "failed", error: info.state.error }
            : await context.client
                .rpc(complianceDefinition(`${control.plugin}.compliance`))
                .status({}, options)
                .then(
                  (status) => ({ kind: "answered" as const, status }),
                  (cause) => ({ kind: "no answer" as const, error: describe(cause) }),
                )
      return { ...control, availability }
    }),
  )
  const models = (await context.client.model.list(options ?? {})).data
  return {
    generated: new Date().toISOString(),
    opencode: { version: context.app.version, channel: context.app.channel },
    location: location?.directory ?? "the server's default location",
    controls: entries,
    models: models.map((model) => ({ providerID: model.providerID, id: model.id, name: model.name })),
    ...(await acknowledgement()),
  }
}

/** Whether this person acknowledged the current notice: a yes or no, never the record itself. */
async function acknowledgement() {
  const result = await readSettings(process.env, process.platform)
  if (result.status !== "on" || result.settings.notice === undefined) return {}
  const records = await readRecord(result.settings.directory)
  return {
    acknowledged: isAcknowledged(records, os.userInfo().username, noticeVersion(result.settings.notice)),
  }
}

/**
 * Writes the evidence to a new folder named after the time, readable by its owner only. Nothing existing is replaced.
 */
export async function writeEvidence(directory: string, generated: string, files: Record<string, string>) {
  const folder = path.join(directory, `opencode-compliance-${generated.slice(0, 19).replaceAll(":", "-")}`)
  await mkdir(directory, { recursive: true })
  await mkdir(folder, { mode: 0o700 })
  await Promise.all(
    Object.entries(files).map(([name, content]) =>
      writeFile(path.join(folder, name), content, { mode: 0o600, flag: "wx" }),
    ),
  )
  return folder
}

function describe(cause: unknown) {
  if (cause instanceof Error) return cause.message
  if (typeof cause === "object" && cause !== null && "message" in cause && typeof cause.message === "string")
    return cause.message
  return String(cause)
}
