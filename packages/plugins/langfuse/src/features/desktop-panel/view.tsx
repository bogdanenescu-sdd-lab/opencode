/** @jsxImportSource solid-js */
import { For, Show, type JSX } from "solid-js"
import type { Tone } from "../../shared/presentation/format.js"
import type { PanelModel } from "./model.js"

/** The one app component the panel uses. The window passes `ctx.ui.Button`, so a button looks like the app's own. */
export type ButtonComponent = (props: {
  readonly children: JSX.Element
  readonly size?: "small" | "normal"
  readonly onClick?: () => void
}) => JSX.Element

const tone = (value: Tone) => value

/**
 * The Langfuse tab of a session's side panel. It places what the model says and reads nothing, so it renders the same
 * for the same model. Opening a link is left to `onOpen`.
 */
export function LangfusePanel(props: {
  readonly model: PanelModel
  readonly Button: ButtonComponent
  readonly onOpen: (url: string) => void
  readonly onRate: (traceId: string, rating: "good" | "bad") => void
  /** What went wrong with the last rating, if anything. */
  readonly notice?: string
}) {
  return (
    <section data-component="langfuse-panel" aria-label="Langfuse">
      <Show when={props.model.state === "ready"} fallback={<Waiting state={props.model.state} />}>
        <header data-slot="langfuse-header">
          <h2 data-slot="langfuse-title">
            <span>Langfuse</span>
            <Show when={props.model.connection}>
              {(connection) => <span data-tone={tone(connection().tone)}>{connection().text}</span>}
            </Show>
          </h2>
          <Show when={props.model.detail}>{(detail) => <p data-slot="langfuse-faint">{detail()}</p>}</Show>
          <Show when={props.model.message}>{(message) => <p data-slot="langfuse-muted">{message()}</p>}</Show>
          <p data-slot="langfuse-faint">{props.model.delivery}</p>
          <Show when={props.model.problem}>
            {(problem) => <p data-tone={tone(problem().tone)}>{problem().text}</p>}
          </Show>
        </header>

        <Show when={props.model.totals}>
          {(totals) => (
            <div data-slot="langfuse-totals">
              <p>{totals().headline}</p>
              <p data-slot="langfuse-muted">{totals().tokens}</p>
              <p data-slot="langfuse-muted">{totals().timing}</p>
              <Show when={totals().errors}>{(errors) => <p data-tone="error">{errors()}</p>}</Show>
              <p data-slot="langfuse-faint">{totals().counting}</p>
            </div>
          )}
        </Show>

        <Show when={props.model.empty}>{(empty) => <p data-slot="langfuse-notice">{empty()}</p>}</Show>

        <Show when={props.notice}>
          {(notice) => (
            <p data-tone="error" role="alert">
              {notice()}
            </p>
          )}
        </Show>

        <Show when={props.model.turns.length > 0}>
          <ul data-slot="langfuse-turns" aria-label="Turns">
            <For each={props.model.turns}>
              {(turn) => (
                <li data-slot="langfuse-turn">
                  <span data-tone={tone(turn.tone)} role="img" aria-label={turn.outcome} title={turn.outcome}>
                    {turn.mark}
                  </span>
                  <span data-slot="langfuse-turn-main">
                    <span>{turn.time}</span>
                    <span data-slot="langfuse-muted">{turn.took}</span>
                  </span>
                  <span data-slot="langfuse-turn-actions">
                    <Show when={turn.canRate}>
                      <props.Button size="small" onClick={() => props.onRate(turn.traceId, "good")}>
                        {turn.rating === "good" ? "Good ✓" : "Good"}
                      </props.Button>
                      <props.Button size="small" onClick={() => props.onRate(turn.traceId, "bad")}>
                        {turn.rating === "bad" ? "Bad ✓" : "Bad"}
                      </props.Button>
                    </Show>
                    <Show when={turn.url}>
                      {(url) => (
                        <props.Button size="small" onClick={() => props.onOpen(url())}>
                          Open
                        </props.Button>
                      )}
                    </Show>
                  </span>
                  <span data-slot="langfuse-turn-detail">
                    {turn.facts}
                    <Show when={turn.models !== ""}>{` · ${turn.models}`}</Show>
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>

        <Show when={props.model.sessionUrl}>
          {(url) => (
            <div data-slot="langfuse-actions">
              <props.Button onClick={() => props.onOpen(url())}>Open session in Langfuse</props.Button>
            </div>
          )}
        </Show>
      </Show>
    </section>
  )
}

function Waiting(props: { readonly state: PanelModel["state"] }) {
  return (
    <p data-slot="langfuse-notice" role="status">
      {props.state === "unavailable" ? "Waiting for the Langfuse plugin on the server…" : "Loading Langfuse figures…"}
    </p>
  )
}
