import { formatReports, type FileReport } from "../../shared/diagnostic.js"

export const maxDiagnostics = 50

/** On request the model also gets warnings: it asked, so the extra context is wanted. */
export function toolReport(input: {
  readonly reports: ReadonlyArray<FileReport>
  readonly unsupported: ReadonlyArray<string>
  readonly outside: ReadonlyArray<string>
}) {
  const report = formatReports(input.reports, {
    severities: ["error", "warning"],
    max: maxDiagnostics,
    heading: "Errors and warnings reported by the language server:",
  })
  const checked = input.reports.map((item) => item.file)
  return [
    report ?? (checked.length > 0 ? `No errors or warnings in ${checked.join(", ")}.` : undefined),
    input.unsupported.length > 0 ? `No language server is configured for: ${input.unsupported.join(", ")}.` : undefined,
    input.outside.length > 0
      ? `Only files inside the project are checked. Skipped: ${input.outside.join(", ")}.`
      : undefined,
  ]
    .filter((part) => part !== undefined)
    .join("\n\n")
}
