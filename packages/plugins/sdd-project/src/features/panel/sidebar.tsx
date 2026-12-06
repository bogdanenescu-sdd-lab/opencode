import { For, Show } from "solid-js"
import type { Snapshot } from "../../shared/rpc.js"
import { panelLines } from "./lines.js"
import type { Palette } from "./palette.js"

/**
 * The project's status in the sidebar. It shows nothing when the folder is not a project or the plugin has not
 * answered, so a session outside a project has no gap.
 */
export function ProjectSection(props: { readonly palette: Palette; readonly snapshot: Snapshot | null | undefined }) {
  const lines = () => (props.snapshot ? panelLines(props.snapshot) : [])
  return (
    <Show when={lines().length > 0}>
      <box>
        <text fg={props.palette.base}>
          <b>Project</b>
        </text>
        <For each={lines()}>{(line) => <text fg={props.palette[line.tone]}>{line.text}</text>}</For>
      </box>
    </Show>
  )
}
