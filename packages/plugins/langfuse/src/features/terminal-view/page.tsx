import { For, Show } from "solid-js"
import type { Summary } from "../../rpc.js"
import {
  clock,
  coverage,
  compact,
  connectionLine,
  deliveryLine,
  deliveryProblem,
  duration,
  fit,
  money,
  plural,
  tokensLine,
  windowRows,
} from "../../shared/presentation/format.js"
import { toneColor, type Palette } from "./palette.js"
import { headerLine, turnLine } from "./rows.js"
import type { ViewState } from "../../shared/presentation/state.js"

export const pageHelp = "↑↓ select · o open in Langfuse · s session · y copy link · g good · b bad · esc back"

/**
 * Lines the page always uses besides the list of turns, with one to spare. Optional lines are added to it as they appear.
 * The list is the only part that may shrink, so a terminal that is too short clips the end of the list, not the rest.
 */
const chromeLines = 17

/**
 * The full page for one session: the connection, the session's totals, and its turns with the selected one's link. It
 * draws what it is given and reads nothing, so it renders the same for the same figures.
 */
export function TracePage(props: {
  readonly palette: Palette
  readonly view: ViewState
  readonly size: { readonly width: number; readonly height: number }
  readonly selected: number
  readonly timeZone?: string
}) {
  const width = () => Math.max(20, props.size.width - 4)
  const summary = () => props.view.summary()
  const status = () => props.view.status()
  const turns = (): Summary["turns"] => summary()?.turns ?? []
  const optionalLines = () => {
    const current = status()
    const totals = summary()?.totals
    return (
      (current?.message === undefined ? 0 : 1) +
      (current === undefined || deliveryProblem(current) === undefined ? 0 : 1) +
      (totals !== undefined && totals.stepErrors + totals.toolErrors + totals.failedTurns > 0 ? 1 : 0) +
      (props.view.unavailable() ? 2 : 0)
    )
  }
  const rows = () =>
    windowRows(props.selected, turns().length, Math.max(3, props.size.height - chromeLines - optionalLines()))
  const shown = () => turns().slice(rows().start, rows().end)
  const link = () => turns()[props.selected]?.url
  const rating = () => turns()[props.selected]?.rating
  return (
    <box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1}>
      <box flexDirection="column" flexShrink={0}>
        <text fg={props.palette.base}>
          <b>Langfuse</b>
          <Show when={status()}>
            {(current) => (
              <span
                style={{ fg: toneColor(props.palette, connectionLine(current()).tone) }}
              >{`  ${fit(connectionLine(current()).text, width())}`}</span>
            )}
          </Show>
        </text>
        <Show when={status()}>
          {(current) => (
            <>
              <text fg={props.palette.muted}>
                {fit(
                  `${current().host}${current().projectName === undefined ? "" : ` · project ${current().projectName}`} · environment ${current().environment}`,
                  width(),
                )}
              </text>
              <Show when={current().message !== undefined}>
                <text fg={props.palette.muted}>{current().message}</text>
              </Show>
              <text fg={props.palette.muted}>{fit(deliveryLine(current()), width())}</text>
              <Show when={deliveryProblem(current())}>
                {(problem) => <text fg={toneColor(props.palette, problem().tone)}>{problem().text}</text>}
              </Show>
            </>
          )}
        </Show>
      </box>

      <Show when={props.view.unavailable()}>
        <text fg={props.palette.muted} flexShrink={0}>
          Waiting for the Langfuse plugin on the server…
        </text>
      </Show>

      <Show
        when={summary()}
        fallback={
          <Show when={!props.view.unavailable() && summary() === null}>
            <text fg={props.palette.muted}>No turns have been recorded for this session yet.</text>
          </Show>
        }
      >
        {(current) => (
          <box flexDirection="column" flexShrink={0}>
            <text fg={props.palette.base}>
              {`${plural(current().totals.turns, "turn")} · ${plural(current().totals.steps, "model call")} · ${plural(current().totals.toolCalls, "tool call")}${current().totals.compactions > 0 ? ` · ${plural(current().totals.compactions, "compaction")}` : ""}`}
            </text>
            <text fg={props.palette.muted}>{fit(tokensLine(current().totals.tokens), width())}</text>
            <text fg={props.palette.muted}>
              {fit(
                [
                  `${duration(current().totals.durationMs)} in turns`,
                  ...(current().averageFirstTokenMs === undefined
                    ? []
                    : [`${compact(current().averageFirstTokenMs ?? 0)} ms to first token`]),
                  ...(current().averageStepMs === undefined
                    ? []
                    : [`${duration(current().averageStepMs ?? 0)} per model call`]),
                  ...(money(current().totals.cost) === undefined ? [] : [money(current().totals.cost) ?? ""]),
                ].join(" · "),
                width(),
              )}
            </text>
            <Show when={current().totals.stepErrors + current().totals.toolErrors + current().totals.failedTurns > 0}>
              <text fg={props.palette.error}>
                {fit(
                  [
                    ...(current().totals.failedTurns > 0 ? [plural(current().totals.failedTurns, "failed turn")] : []),
                    ...(current().totals.stepErrors > 0
                      ? [plural(current().totals.stepErrors, "model call error")]
                      : []),
                    ...(current().totals.toolErrors > 0 ? [plural(current().totals.toolErrors, "tool error")] : []),
                  ].join(" · "),
                  width(),
                )}
              </text>
            </Show>
            <text fg={props.palette.muted}>{fit(coverage(current(), props.timeZone), width())}</text>
          </box>
        )}
      </Show>

      <Show when={turns().length > 0}>
        <box flexDirection="column" flexShrink={1} overflow="hidden">
          <text fg={props.palette.muted} flexShrink={0}>
            {headerLine(width())}
          </text>
          <For each={shown()}>
            {(row, index) => {
              const line = () =>
                turnLine(row, {
                  now: props.view.now(),
                  width: width(),
                  ...(props.timeZone === undefined ? {} : { timeZone: props.timeZone }),
                })
              const selected = () => rows().start + index() === props.selected
              return (
                <text fg={selected() ? props.palette.base : props.palette.muted} flexShrink={0}>
                  <span style={{ fg: toneColor(props.palette, line().tone) }}>
                    {selected() ? "›" : " "}
                    {line().mark}
                  </span>
                  {` ${line().text}`}
                </text>
              )
            }}
          </For>
        </box>
      </Show>

      <box flexDirection="column" flexShrink={0}>
        <Show when={turns().length > rows().end - rows().start}>
          <text fg={props.palette.muted}>{`${rows().start + 1}–${rows().end} of ${turns().length}`}</text>
        </Show>
        <Show when={link() ?? rating()}>
          <text fg={props.palette.muted}>
            {fit(`${rating() === undefined ? "" : `rated ${rating()} · `}${link() ?? ""}`, width())}
          </text>
        </Show>
        <text fg={props.palette.muted}>{fit(pageHelp, width())}</text>
      </box>
    </box>
  )
}
