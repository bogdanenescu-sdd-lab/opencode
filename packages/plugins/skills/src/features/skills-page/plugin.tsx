import { Plugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal, onCleanup } from "solid-js"
import { Definition, type Report } from "../../rpc.js"
import { actionFor, moveSelection } from "./domain.js"
import { SkillsPage, type Palette } from "./page.js"

function paletteFrom(theme: Plugin.Context["theme"]): Palette {
  return {
    base: theme.text.base,
    muted: theme.text.muted,
    // A skill with something to look at is a warning about it.
    warning: theme.text.feedback.warning.base,
    error: theme.text.feedback.error.base,
  }
}

function SkillsContainer(props: { readonly context: Plugin.Context; readonly onClose: () => void }) {
  const rpc = props.context.client.rpc(Definition)
  // The plugin runs in the project's location.
  const options = () => {
    const directory = props.context.location?.directory
    return directory === undefined ? undefined : { location: { directory } }
  }
  const [report, setReport] = createSignal<Report>()
  const [error, setError] = createSignal<string>()
  const [message, setMessage] = createSignal<string>()
  const [selected, setSelected] = createSignal(0)
  const [confirming, setConfirming] = createSignal<string>()
  const palette = createMemo(() => paletteFrom(props.context.theme))
  const dimensions = useTerminalDimensions()

  const load = async () => {
    try {
      const next = await rpc.report({}, options())
      setReport(next)
      setError(undefined)
      setSelected((current) => moveSelection(current, 0, next.rows.length))
    } catch {
      setError("The skills plugin did not answer. Is it installed on the server?")
    }
  }
  void load()
  onCleanup(rpc.events.on("changed", () => void load()))

  const run = async (key: "update" | "remove") => {
    const row = report()?.rows[selected()]
    const action = actionFor(row, key)
    if (!action.ok) {
      setMessage(action.message)
      return
    }
    // Removing deletes files, so it takes a second press.
    if (key === "remove" && confirming() !== row?.id) {
      setConfirming(row?.id)
      setMessage(`Press x again to remove ${row?.id}.`)
      return
    }
    setConfirming(undefined)
    setMessage(`Running /skill ${action.text}…`)
    try {
      const reply = await rpc.run({ text: action.text }, options())
      setMessage(reply.summary)
      await load()
    } catch {
      setMessage("The skills plugin did not answer.")
    }
  }

  props.context.keymap.layer(() => ({
    commands: [
      { bind: "escape", title: "back", run: props.onClose },
      {
        bind: "up,k",
        title: "Previous skill",
        group: "Skills",
        run: () => {
          setConfirming(undefined)
          setSelected((current) => moveSelection(current, -1, report()?.rows.length ?? 0))
        },
      },
      {
        bind: "down,j",
        title: "Next skill",
        group: "Skills",
        run: () => {
          setConfirming(undefined)
          setSelected((current) => moveSelection(current, 1, report()?.rows.length ?? 0))
        },
      },
      { bind: "u", title: "Update the skill", group: "Skills", run: () => void run("update") },
      { bind: "x", title: "Remove the skill", group: "Skills", run: () => void run("remove") },
      {
        bind: "r",
        title: "Refresh",
        group: "Skills",
        run: () => {
          setMessage(undefined)
          void load()
        },
      },
    ],
  }))

  return (
    <SkillsPage
      palette={palette()}
      report={report()}
      error={error()}
      message={message()}
      selected={selected()}
      size={dimensions()}
    />
  )
}

export default Plugin.define({
  id: "opencode.skills",
  setup(context) {
    const [previous, setPrevious] = createSignal({ ...context.ui.router.current() })
    context.ui.router.register({
      name: "skills",
      render: () => <SkillsContainer context={context} onClose={() => context.ui.router.navigate(previous())} />,
    })
    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "skills.page",
              title: "Skills doctor",
              description: "Every skill, what isn't applied, what it costs, and the ones /skill installed",
              group: "System",
              slash: { name: "skill-doctor" },
              palette: true,
              run() {
                const current = context.ui.router.current()
                if (current.type === "plugin" && current.name === "skills") return
                // The router exposes a mutable store; keep a copy of the route to come back to.
                setPrevious({ ...current })
                context.ui.dialog.clear()
                context.ui.router.navigate({ type: "plugin", name: "skills" })
              },
            },
          ],
        }))
        return null
      },
    })
  },
})
