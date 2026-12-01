import type { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal, For, Match, onMount, Switch } from "solid-js"
import { buildReport, type CostReport, type ModelRef } from "../cost-report/domain.js"
import { loadUsage } from "../cost-report/load.js"
import { reportLines, type ModelDetails } from "./lines.js"

type State =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly report: CostReport }
  | { readonly status: "failed"; readonly message: string }

/** `/cost`: what one session, with its subagents, has used, read fresh from the server when opened. */
export function CostDialog(props: { readonly context: Plugin.Context; readonly sessionID: string }) {
  const theme = props.context.theme.surface("dialog")
  const dimensions = useTerminalDimensions()
  const [state, setState] = createSignal<State>({ status: "loading" })

  // The models of the session's own location, which is what a model reference in its history points into.
  const models = createMemo(() => {
    const location = props.context.data.session.get(props.sessionID)?.location
    const list = props.context.data.location.model.list(location) ?? []
    return new Map<string, ModelDetails>(
      list.map((model) => [
        key(model),
        { name: model.name, ...(model.limit.context > 0 ? { context: model.limit.context } : {}) },
      ]),
    )
  })

  onMount(() => {
    // The model list may not be loaded yet when /cost is the first thing that needs it; names fill in once it is.
    void props.context.data.location.model
      .sync(props.context.data.session.get(props.sessionID)?.location)
      .catch(() => undefined)
    loadUsage(props.context.client, props.sessionID).then(
      (usage) => setState({ status: "ready", report: buildReport(usage) }),
      (cause: unknown) =>
        setState({ status: "failed", message: cause instanceof Error ? cause.message : String(cause) }),
    )
  })

  return (
    <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          Session cost
        </text>
        <text fg={theme.text.muted}>esc</text>
      </box>
      <Switch>
        <Match when={state().status === "loading"}>
          <text fg={theme.text.muted}>Reading the session…</text>
        </Match>
        <Match when={readyState(state())}>
          {(ready) => (
            <box flexDirection="column">
              <For each={reportLines(ready().report, (model) => models().get(key(model)), dimensions().width)}>
                {(line) => (
                  <text
                    fg={line.tone === "muted" ? theme.text.muted : theme.text.base}
                    attributes={line.bold ? TextAttributes.BOLD : undefined}
                    wrapMode="word"
                  >
                    {line.text || " "}
                  </text>
                )}
              </For>
            </box>
          )}
        </Match>
        <Match when={failedState(state())}>
          {(failed) => (
            <text fg={theme.text.feedback.error.base} wrapMode="word">
              Could not read the session: {failed().message}
            </text>
          )}
        </Match>
      </Switch>
    </box>
  )
}

function key(model: ModelRef) {
  return `${model.providerID}/${model.id}`
}

function readyState(state: State) {
  return state.status === "ready" ? state : undefined
}

function failedState(state: State) {
  return state.status === "failed" ? state : undefined
}
