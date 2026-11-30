import { Plugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal } from "solid-js"
import { contextPorts, openUrl } from "./adapters.js"
import { moveSelection } from "../../shared/presentation/format.js"
import { paletteFrom } from "./palette.js"
import { TracePage } from "./page.js"
import type { ViewPorts } from "../../shared/presentation/ports.js"
import { SidebarSection } from "./sidebar.js"
import { createViewState } from "../../shared/presentation/state.js"

function SidebarContainer(props: {
  readonly context: Plugin.Context
  readonly ports: ViewPorts
  readonly sessionID: string
}) {
  const view = createViewState(props.ports, () => props.sessionID)
  const palette = createMemo(() => paletteFrom(props.context.theme))
  return <SidebarSection palette={palette()} view={view} />
}

function TraceContainer(props: {
  readonly context: Plugin.Context
  readonly ports: ViewPorts
  readonly sessionID: string
  readonly onClose: () => void
}) {
  const view = createViewState(props.ports, () => props.sessionID)
  const palette = createMemo(() => paletteFrom(props.context.theme))
  const dimensions = useTerminalDimensions()
  const [selected, setSelected] = createSignal(0)
  const count = () => view.summary()?.turns.length ?? 0
  const move = (by: number) => setSelected((current) => moveSelection(current, by, count()))
  const link = (kind: "turn" | "session") => {
    const summary = view.summary()
    return kind === "turn" ? summary?.turns[selected()]?.url : summary?.url
  }
  const toast = props.context.ui.toast
  const open = async (url: string | undefined, what: string) => {
    if (url === undefined) {
      toast.show({ message: "Langfuse has not said which project this is yet, so there is no link.", variant: "info" })
      return
    }
    if (await openUrl(url)) return
    // No browser could be started, so the link goes to the clipboard instead.
    props.context.renderer.copyToClipboardOSC52(url)
    toast.show({ message: `Could not open the browser. Copied the ${what} link instead.`, variant: "warning" })
  }

  const rate = async (rating: "good" | "bad") => {
    const turn = view.summary()?.turns[selected()]
    if (turn === undefined) return
    if (turn.outcome === "running") {
      toast.show({ message: "Rate the turn when it has finished.", variant: "info" })
      return
    }
    const failure = await view.rate(turn.traceId, rating)
    toast.show(
      failure === undefined
        ? { message: `Rated the turn ${rating} in Langfuse.`, variant: "success" }
        : { message: failure, variant: "warning" },
    )
  }

  props.context.keymap.layer(() => ({
    commands: [
      { bind: "escape", title: "back", run: props.onClose },
      { bind: "up,k", title: "Previous turn", group: "Langfuse", run: () => move(-1) },
      { bind: "down,j", title: "Next turn", group: "Langfuse", run: () => move(1) },
      { bind: "o", title: "Open the turn in Langfuse", group: "Langfuse", run: () => void open(link("turn"), "turn") },
      {
        bind: "s",
        title: "Open the session in Langfuse",
        group: "Langfuse",
        run: () => void open(link("session"), "session"),
      },
      { bind: "g", title: "Rate the turn good", group: "Langfuse", run: () => void rate("good") },
      { bind: "b", title: "Rate the turn bad", group: "Langfuse", run: () => void rate("bad") },
      {
        bind: "y",
        title: "Copy the turn's Langfuse link",
        group: "Langfuse",
        run() {
          const url = link("turn")
          if (url === undefined) return
          props.context.renderer.copyToClipboardOSC52(url)
          toast.show({ message: "Copied the link to the turn.", variant: "success" })
        },
      },
    ],
  }))

  return <TracePage palette={palette()} view={view} size={dimensions()} selected={selected()} />
}

export default Plugin.define({
  id: "opencode.langfuse",
  setup(context) {
    const ports = contextPorts(context)

    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarContainer context={context} ports={ports} sessionID={props.sessionID} />,
    })

    const [previous, setPrevious] = createSignal({ ...context.ui.router.current() })
    context.ui.router.register({
      name: "trace",
      render: (input) => (
        <TraceContainer
          context={context}
          ports={ports}
          sessionID={String(input.data?.sessionID ?? "")}
          onClose={() => context.ui.router.navigate(previous())}
        />
      ),
    })
    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "langfuse.trace",
              title: "Langfuse trace",
              description: "Cost, tokens and latency of this session, and its turns in Langfuse",
              group: "System",
              slash: { name: "trace" },
              palette: true,
              run() {
                const current = context.ui.router.current()
                if (current.type === "plugin" && current.name === "trace") return
                if (current.type !== "session") {
                  context.ui.toast.show({ message: "Open a session first to see its Langfuse trace.", variant: "info" })
                  return
                }
                // The router exposes a mutable store; retain the route before navigating.
                setPrevious({ ...current })
                context.ui.dialog.clear()
                context.ui.router.navigate({ type: "plugin", name: "trace", data: { sessionID: current.sessionID } })
              },
            },
          ],
        }))
        return null
      },
    })
  },
})
