export type Severity = "error" | "warning" | "information" | "hint"

export interface Diagnostic {
  /** 1-based, as editors and compilers show it. */
  readonly line: number
  readonly character: number
  readonly severity: Severity
  readonly message: string
  readonly source?: string
  readonly code?: string
}

export interface FileReport {
  /** Path shown to the model, relative to the project when inside it. */
  readonly file: string
  readonly diagnostics: ReadonlyArray<Diagnostic>
}

const severities: ReadonlyArray<Severity> = ["error", "warning", "information", "hint"]

/** LSP numbers severities from 1 (error) to 4 (hint). A diagnostic without one is treated as an error. */
export function severityFrom(value: number | undefined): Severity {
  return severities[(value ?? 1) - 1] ?? "error"
}

export function formatReports(
  reports: ReadonlyArray<FileReport>,
  options: { readonly severities: ReadonlyArray<Severity>; readonly max: number; readonly heading: string },
) {
  const kept = reports
    .map((report) => ({
      file: report.file,
      diagnostics: report.diagnostics.filter((diagnostic) => options.severities.includes(diagnostic.severity)),
    }))
    .filter((report) => report.diagnostics.length > 0)
  const total = kept.reduce((sum, report) => sum + report.diagnostics.length, 0)
  if (total === 0) return undefined
  const lines = kept.flatMap((report) => [
    `${report.file}: ${count(report.diagnostics)}`,
    ...report.diagnostics.map((diagnostic) => `  ${formatDiagnostic(diagnostic)}`),
  ])
  // Cap the diagnostic lines, never the file headings, so the model still sees which files have problems.
  const shown = capDiagnostics(lines, options.max)
  return [
    "<diagnostics>",
    options.heading,
    ...shown,
    ...(total > options.max ? [`(${total - options.max} more not shown)`] : []),
    "</diagnostics>",
  ].join("\n")
}

function capDiagnostics(lines: ReadonlyArray<string>, max: number) {
  const state = { shown: 0 }
  return lines.filter((line) => {
    if (!line.startsWith("  ")) return true
    state.shown++
    return state.shown <= max
  })
}

function count(diagnostics: ReadonlyArray<Diagnostic>) {
  return severities
    .map((severity) => [severity, diagnostics.filter((item) => item.severity === severity).length] as const)
    .filter((entry) => entry[1] > 0)
    .map((entry) => `${entry[1]} ${entry[0]}${entry[1] === 1 ? "" : "s"}`)
    .join(", ")
}

function formatDiagnostic(diagnostic: Diagnostic) {
  const origin = [diagnostic.source, diagnostic.code].filter((part) => part !== undefined).join(" ")
  return `${diagnostic.line}:${diagnostic.character} ${diagnostic.severity}${origin ? ` [${origin}]` : ""}: ${diagnostic.message}`
}
