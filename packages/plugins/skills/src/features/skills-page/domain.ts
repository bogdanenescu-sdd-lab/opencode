// What the terminal UI's skills page shows, worked out without a terminal so it can be tested on its own.
import type { Report, ReportRow } from "../../rpc.js"

/** The first and one-past-last row to show so the selected row stays in view. */
export function visibleRange(selected: number, count: number, room: number) {
  const size = Math.max(1, Math.min(room, count))
  const start = Math.min(Math.max(0, selected - Math.floor(size / 2)), Math.max(0, count - size))
  return { start, end: Math.min(count, start + size) }
}

/** Moves the selection, staying within the rows. */
export function moveSelection(current: number, by: number, count: number) {
  if (count === 0) return 0
  return Math.min(count - 1, Math.max(0, current + by))
}

/** `!` for a skill with something to look at, `·` otherwise. */
export const markOf = (row: ReportRow) => (row.notes.length > 0 ? "!" : "·")

/** The page's first line: how many skills, and what the list costs against its budget. */
export function headline(report: Report) {
  const problems = report.rows.filter((row) => row.notes.length > 0).length
  return [
    `${report.total} skills`,
    `${report.offered} offered to the model`,
    problems === 0 ? "no problems" : `${problems} to look at`,
    `~${report.listedTokens} tokens listed (${report.listedChars} of ${report.budgetChars} characters)`,
  ].join(" · ")
}

/** The lines about the selected skill, under the list. */
export function detailLines(row: ReportRow) {
  return [
    `${row.id}${row.name === row.id ? "" : ` (${row.name})`} · ${row.location}`,
    ...(row.description === undefined ? [] : [row.description]),
    ...(row.installed === undefined
      ? []
      : [`Installed with /skill from ${row.installed.source} (${row.installed.scope}), ${row.installed.installedAt}`]),
    row.facts.join(" · "),
    ...row.notes.map((note) => `! ${note}`),
  ]
}

/** What `u` and `x` do for the selected skill: only skills `/skill` installed can be updated or removed. */
export function actionFor(row: ReportRow | undefined, key: "update" | "remove") {
  if (row === undefined) return { ok: false as const, message: "No skill is selected." }
  if (row.installed === undefined)
    return {
      ok: false as const,
      message: `${row.id} wasn't installed with /skill, so it can't be ${key === "update" ? "updated" : "removed"} here.`,
    }
  const scope = row.installed.scope === "user" ? " --user" : ""
  return { ok: true as const, text: key === "update" ? `update ${row.id}` : `remove ${row.id}${scope}` }
}

/** Puts a line on one line and cuts it to the width, with an ellipsis. Spaces within a line, such as padding, stay. */
export function fit(text: string, width: number) {
  const flat = text.replace(/\s*\n\s*/g, " ")
  return flat.length <= width ? flat : `${flat.slice(0, Math.max(0, width - 1))}…`
}
