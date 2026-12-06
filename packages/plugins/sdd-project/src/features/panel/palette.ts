import type { Plugin } from "@opencode/plugin/tui"
import type { Tone } from "./lines.js"

type Color = Plugin.Context["theme"]["text"]["base"]

/**
 * The panel's colours, each chosen by what it says. Success, warning and error are feedback tokens because the lines
 * they colour report a status: a stage or task that finished, a run that stopped, a task that is blocked.
 */
export type Palette = Readonly<Record<Tone, Color>>

export function paletteFrom(theme: Plugin.Context["theme"]): Palette {
  return {
    base: theme.text.base,
    muted: theme.text.muted,
    ok: theme.text.feedback.success.base,
    warning: theme.text.feedback.warning.base,
    error: theme.text.feedback.error.base,
  }
}
