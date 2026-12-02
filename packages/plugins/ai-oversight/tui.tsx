import os from "os"
import { Plugin } from "@opencode/plugin/tui"
import { appendRecord, readRecord } from "./src/features/notice/adapters.js"
import { isAcknowledged, noticeMessage, noticeVersion } from "./src/features/notice/domain.js"
import { readSettings, type Settings } from "./src/shared/settings.js"

// Informs each person that they work with AI and what that means for them (EU AI Act Articles 4 and 26(7)), and keeps
// a record of who acknowledged which version of the notice. It runs where the person is: in the terminal UI.
export default Plugin.define({
  id: "opencode.ai-oversight",
  setup(context) {
    const started = { value: false }
    context.ui.slot({
      append: "app",
      render() {
        if (!started.value) {
          started.value = true
          void startup(context).catch((cause) =>
            failed(context, "check whether you acknowledged the AI use notice", cause),
          )
        }
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "ai-oversight.notice",
              title: "AI use notice",
              description: "Show your organisation's notice on using AI, and acknowledge it",
              group: "Help",
              slash: { name: "ai-notice" },
              palette: true,
              run() {
                void settingsOrToast(context)
                  .then((settings) => settings && showNotice(context, settings, "asked"))
                  .catch((cause) => failed(context, "show the AI use notice", cause))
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

async function startup(context: Context) {
  const settings = await settingsOrToast(context)
  if (settings) await showNotice(context, settings, "startup")
}

/**
 * Shows the notice until it is acknowledged, when required. At start-up it is shown only to someone who hasn't
 * acknowledged this version. An acknowledgement is recorded; closing the notice is not.
 */
async function showNotice(context: Context, settings: Settings, when: "startup" | "asked") {
  const notice = settings.notice
  if (notice === undefined) {
    if (when === "asked")
      context.ui.toast.show({ message: "Your organisation has not set an AI use notice.", variant: "info" })
    return
  }
  const version = noticeVersion(notice)
  const user = os.userInfo().username
  const acknowledged = isAcknowledged(await readRecord(settings.directory), user, version)
  if (when === "startup" && acknowledged) return
  for (;;) {
    const shown = Date.now()
    const confirmed = await context.ui.dialog.confirm({
      title: notice.title,
      message: noticeMessage(notice),
      label: { confirm: "I understand", cancel: notice.required && !acknowledged ? "Remind me" : "Close" },
    })
    // The notice can open while someone is typing, and Enter confirms it, so an answer faster than anyone reads is not
    // taken as an acknowledgement.
    if (confirmed && Date.now() - shown < minimumReadMs) {
      context.ui.toast.show({ message: "Take a moment to read the notice.", variant: "info" })
      continue
    }
    if (confirmed) {
      const file = await appendRecord(settings.directory, {
        time: new Date().toISOString(),
        user,
        host: os.hostname(),
        version,
        title: notice.title,
      })
      context.ui.toast.show({ message: `Acknowledgement recorded in ${file}`, variant: "success" })
      return
    }
    if (!notice.required || acknowledged) return
    context.ui.toast.show({
      message:
        "Your organisation asks you to acknowledge this notice before using OpenCode. To leave instead, press Ctrl+C now.",
      variant: "warning",
      duration: 4_000,
    })
    // The notice comes back after a pause long enough to read the reminder, or to quit: Ctrl+C reaches OpenCode only
    // while no dialog is open.
    await Bun.sleep(4_000)
  }
}

const minimumReadMs = 2_000

function failed(context: Context, what: string, cause: unknown) {
  context.ui.toast.show({
    title: "AI oversight",
    message: `Could not ${what}: ${cause instanceof Error ? cause.message : String(cause)}`,
    variant: "error",
    duration: 30_000,
  })
}

async function settingsOrToast(context: Context) {
  const result = await readSettings(process.env, process.platform)
  if (result.status === "on") return result.settings
  if (result.status === "invalid")
    context.ui.toast.show({
      title: "AI oversight settings are invalid",
      message: `${result.path}: ${result.error}`,
      variant: "error",
      duration: 30_000,
    })
  return undefined
}
