/** @jsxImportSource solid-js */
import {
  Panel,
  Plugin,
  SettingsPage,
  Style,
  type Context,
  type MountedSession,
  type PanelProps,
  type PanelTab,
} from "@opencode/plugin/gui"
import { createMemo, createSignal, For, Show } from "solid-js"
import { createViewState } from "../../shared/presentation/state.js"
import { guiPorts } from "./adapters.js"
import { panelModel, settingsRows } from "./model.js"
import { panelCss } from "./styles.js"
import { LangfusePanel } from "./view.js"

// `server` is the server whose plugin this view reads. It is the key of the view: a new server mounts a new one.
function PanelContent(props: { readonly ctx: Context; readonly panel: PanelProps; readonly server: string }) {
  const view = createViewState(
    guiPorts(() => props.panel.session),
    () => props.panel.session.id,
  )
  const model = createMemo(() =>
    panelModel({ summary: view.summary(), status: view.status(), unavailable: view.unavailable(), now: view.now() }),
  )
  const [notice, setNotice] = createSignal<string>()
  return (
    <LangfusePanel
      model={model()}
      Button={props.ctx.ui.Button}
      onOpen={(url) => props.ctx.system.openExternal(url)}
      onRate={(traceId, rating) => void view.rate(traceId, rating).then(setNotice)}
      notice={notice()}
    />
  )
}

// The plugin runs in a session's server, so a session on another server starts a fresh view of that server.
function PanelContainer(props: { readonly ctx: Context; readonly panel: PanelProps }) {
  return (
    <Show when={props.panel.session.server.id} keyed>
      {(server) => <PanelContent ctx={props.ctx} panel={props.panel} server={server} />}
    </Show>
  )
}

function SettingsContent(props: { readonly ctx: Context; readonly session: MountedSession }) {
  const view = createViewState(
    guiPorts(() => props.session),
    () => props.session.id,
  )
  const rows = createMemo(() => settingsRows(view.status()))
  const host = () => view.status()?.host
  return (
    <props.ctx.ui.SettingsLayout
      title="Langfuse"
      description="Traces of this app's sessions, with their cost, tokens and timing."
      actions={
        <Show when={host()}>
          {(url) => (
            <props.ctx.ui.Button onClick={() => props.ctx.system.openExternal(url())}>
              Open Langfuse
            </props.ctx.ui.Button>
          )}
        </Show>
      }
    >
      <props.ctx.ui.SettingsSection title="Connection">
        <Show
          when={rows().length > 0}
          fallback={
            <props.ctx.ui.SettingsRow title="Status">
              {view.unavailable() ? "Waiting for the Langfuse plugin on the server…" : "Loading…"}
            </props.ctx.ui.SettingsRow>
          }
        >
          <For each={rows()}>
            {(row) => (
              <props.ctx.ui.SettingsRow title={row.title}>
                <span data-tone={row.tone}>{row.value}</span>
              </props.ctx.ui.SettingsRow>
            )}
          </For>
        </Show>
      </props.ctx.ui.SettingsSection>
    </props.ctx.ui.SettingsLayout>
  )
}

function SettingsContainer(props: { readonly ctx: Context }) {
  return (
    <Show
      when={props.ctx.sessions.current()}
      keyed
      fallback={
        <props.ctx.ui.SettingsLayout title="Langfuse" description="Open a session to see the connection to Langfuse.">
          <></>
        </props.ctx.ui.SettingsLayout>
      }
    >
      {(session) => <SettingsContent ctx={props.ctx} session={session} />}
    </Show>
  )
}

export default Plugin.define({
  setup(ctx) {
    ctx.add(Style, panelCss)
    // One tab in every session's side strip. The same object is returned each time, so the host never remounts it.
    const tab: PanelTab = { id: "langfuse", title: "Langfuse", pinned: true, closable: false }
    ctx.add(Panel, {
      id: "langfuse",
      region: "side",
      list: () => [tab],
      render: (panel) => <PanelContainer ctx={ctx} panel={panel} />,
    })
    ctx.add(SettingsPage, { id: "langfuse", title: "Langfuse", render: () => <SettingsContainer ctx={ctx} /> })
  },
})
