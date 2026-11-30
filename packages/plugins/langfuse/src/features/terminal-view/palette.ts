import type { Plugin } from "@opencode/plugin/tui"
import type { Tone } from "../../shared/presentation/format.js"

type Color = Plugin.Context["theme"]["text"]["base"]

/**
 * The colours the view uses, each chosen by what it says. Success, warning and error are feedback tokens because the
 * lines they colour report an outcome: whether Langfuse is reachable, and how a turn ended.
 */
export interface Palette {
  readonly base: Color
  readonly muted: Color
  readonly ok: Color
  readonly warning: Color
  readonly error: Color
}

export function paletteFrom(theme: Plugin.Context["theme"]): Palette {
  return {
    base: theme.text.base,
    muted: theme.text.muted,
    ok: theme.text.feedback.success.base,
    warning: theme.text.feedback.warning.base,
    error: theme.text.feedback.error.base,
  }
}

export function toneColor(palette: Palette, tone: Tone) {
  return tone === "muted" ? palette.muted : palette[tone]
}
