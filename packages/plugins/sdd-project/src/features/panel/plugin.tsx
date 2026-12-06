import { Plugin } from "@opencode/plugin/tui"
import { createMemo } from "solid-js"
import { Definition } from "../../shared/rpc.js"
import { paletteFrom } from "./palette.js"
import { ProjectSection } from "./sidebar.js"
import { createPanelState, type PanelPorts } from "./state.js"

function SidebarContainer(props: { readonly context: Plugin.Context; readonly ports: PanelPorts; readonly sessionID: string }) {
  // The plugin runs in the project's location, which is the session's folder. It is read again as the session's data
  // arrives or the sidebar shows another session.
  const directory = createMemo(
    () => props.context.data.session.get(props.sessionID)?.location.directory ?? props.context.location?.directory,
  )
  const snapshot = createPanelState(props.ports, directory)
  const palette = createMemo(() => paletteFrom(props.context.theme))
  return <ProjectSection palette={palette()} snapshot={snapshot()} />
}

/** The panel's ports, backed by the plugin's RPC in the folder asked about. */
function contextPorts(context: Plugin.Context): PanelPorts {
  const rpc = context.client.rpc(Definition)
  return {
    status: (directory) => rpc.status({}, { location: { directory } }),
    onChanged: (listener) => rpc.events.on("changed", (event) => listener(event.data.directory)),
    onReconnect: (listener) => context.data.on("server.connected", listener),
    after: (ms, run) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    },
  }
}

export default Plugin.define({
  id: "opencode.sdd-project",
  setup(context) {
    const ports = contextPorts(context)
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarContainer context={context} ports={ports} sessionID={props.sessionID} />,
    })
  },
})
