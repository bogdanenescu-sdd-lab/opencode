import { For, Show } from "solid-js"
import {
  compact,
  connectionLine,
  deliveryProblem,
  duration,
  money,
  plural,
  tokensLine,
} from "../../shared/presentation/format.js"
import { toneColor, type Palette } from "./palette.js"
import type { ViewState } from "../../shared/presentation/state.js"

/**
 * The session's Langfuse figures for the sidebar: the connection, what the session has used, and anything wrong.
 * It says nothing until the plugin has answered, so a server without the plugin shows no gap.
 */
export function SidebarSection(props: { readonly palette: Palette; readonly view: ViewState }) {
  const status = () => props.view.status()
  const lines = () => {
    const summary = props.view.summary()
    const current = status()
    if (current === undefined || props.view.unavailable()) return []
    const connection = connectionLine(current)
    const problem = deliveryProblem(current)
    const totals = summary?.totals
    const running = summary?.running === true ? summary.turns[0] : undefined
    const errors = (totals?.stepErrors ?? 0) + (totals?.toolErrors ?? 0) + (totals?.failedTurns ?? 0)
    const cost = money(totals?.cost ?? 0)
    return [
      { text: connection.text, tone: connection.tone },
      ...(current.state === "disabled" && current.message !== undefined
        ? [{ text: current.message, tone: "muted" as const }]
        : []),
      ...(totals === undefined || totals.turns === 0
        ? []
        : [
            { text: `${plural(totals.turns, "turn")} · ${plural(totals.steps, "model call")}`, tone: "muted" as const },
            { text: tokensLine(totals.tokens), tone: "muted" as const },
            {
              text: [duration(totals.durationMs), ...(cost === undefined ? [] : [cost])].join(" · "),
              tone: "muted" as const,
            },
            ...(summary?.averageFirstTokenMs === undefined
              ? []
              : [{ text: `${compact(summary.averageFirstTokenMs)} ms to first token`, tone: "muted" as const }]),
          ]),
      ...(summary?.source === "history" ? [{ text: "from Langfuse history", tone: "muted" as const }] : []),
      ...(running === undefined
        ? []
        : [{ text: `▶ running ${duration(Math.max(0, props.view.now() - running.startedAt))}`, tone: "ok" as const }]),
      ...(errors > 0 ? [{ text: plural(errors, "error"), tone: "error" as const }] : []),
      ...(problem === undefined ? [] : [{ text: problem.text, tone: problem.tone }]),
    ]
  }
  return (
    <Show when={lines().length > 0}>
      <box>
        <text fg={props.palette.base}>
          <b>Langfuse</b>
        </text>
        <For each={lines()}>{(line) => <text fg={toneColor(props.palette, line.tone)}>{line.text}</text>}</For>
      </box>
    </Show>
  )
}
