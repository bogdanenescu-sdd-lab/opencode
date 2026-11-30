import { For, Show } from "solid-js"
import type { RGBA } from "@opentui/core"
import type { Report } from "../../rpc.js"
import { detailLines, fit, headline, markOf, visibleRange } from "./domain.js"

export interface Palette {
  readonly base: RGBA
  readonly muted: RGBA
  readonly warning: RGBA
  readonly error: RGBA
}

export const pageHelp = "↑↓ select · u update · x remove · r refresh · esc back"

/** Lines the page uses besides the list, with room for the selected skill's details. */
const chromeLines = 14

/**
 * The skills page: every skill, those with something to look at marked `!`, and the selected one's details. It draws
 * what it is given and reads nothing, so it renders the same for the same report.
 */
export function SkillsPage(props: {
  readonly palette: Palette
  readonly report?: Report
  readonly error?: string
  readonly message?: string
  readonly selected: number
  readonly size: { readonly width: number; readonly height: number }
}) {
  const width = () => Math.max(20, props.size.width - 4)
  const rows = () => props.report?.rows ?? []
  const range = () => visibleRange(props.selected, rows().length, Math.max(3, props.size.height - chromeLines))
  const selected = () => rows()[props.selected]
  return (
    <box flexDirection="column" paddingX={2} paddingY={1} gap={1} flexGrow={1}>
      <box flexDirection="column" flexShrink={0}>
        <text fg={props.palette.base}>
          <b>Skills</b>
        </text>
        <Show when={props.report} fallback={<text fg={props.palette.muted}>{props.error ?? "Reading skills…"}</text>}>
          {(report) => <text fg={props.palette.muted}>{fit(headline(report()), width())}</text>}
        </Show>
      </box>

      <Show when={rows().length > 0}>
        <box flexDirection="column" flexShrink={1} overflow="hidden">
          <For each={rows().slice(range().start, range().end)}>
            {(row, index) => {
              const isSelected = () => range().start + index() === props.selected
              return (
                <text fg={isSelected() ? props.palette.base : props.palette.muted} flexShrink={0}>
                  <span style={{ fg: row.notes.length > 0 ? props.palette.warning : props.palette.muted }}>
                    {isSelected() ? "›" : " "}
                    {markOf(row)}
                  </span>
                  {fit(` ${row.id.padEnd(22)} ${row.description ?? ""}`, width() - 2)}
                </text>
              )
            }}
          </For>
          <Show when={rows().length > range().end - range().start}>
            <text fg={props.palette.muted}>{`${range().start + 1}–${range().end} of ${rows().length}`}</text>
          </Show>
        </box>
      </Show>

      <Show when={selected()}>
        {(row) => (
          <box flexDirection="column" flexShrink={0}>
            <For each={detailLines(row())}>
              {(line) => (
                <text fg={line.startsWith("! ") ? props.palette.warning : props.palette.muted}>
                  {fit(line, width())}
                </text>
              )}
            </For>
          </box>
        )}
      </Show>

      <box flexDirection="column" flexShrink={0}>
        <Show when={props.message}>{(message) => <text fg={props.palette.base}>{fit(message(), width())}</text>}</Show>
        <text fg={props.palette.muted}>{fit(pageHelp, width())}</text>
      </box>
    </box>
  )
}
