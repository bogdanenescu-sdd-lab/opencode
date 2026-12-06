import { formatReports, type FileReport } from "../../shared/diagnostic.js"

/** The built-in tools that change files. Depending on the model, OpenCode offers edit and write or patch. */
export const editTools: ReadonlySet<string> = new Set(["edit", "write", "patch"])

export const heading = "The language server reports these errors after this change. Fix them before moving on."

/** Only errors are added after an edit: warnings would crowd a small context on every change. */
export function editReport(reports: ReadonlyArray<FileReport>, maxErrors: number) {
  return formatReports(reports, { severities: ["error"], max: maxErrors, heading })
}
