import { describe, expect, test } from "bun:test"
import { formatReports, severityFrom, type Diagnostic } from "./diagnostic.js"

const error = (line: number, message = "Broken"): Diagnostic => ({
  line,
  character: 1,
  severity: "error",
  message,
  source: "typescript",
  code: "2322",
})

describe("severityFrom", () => {
  test("maps LSP severities and treats a missing one as an error", () => {
    expect([1, 2, 3, 4, undefined, 9].map(severityFrom)).toEqual([
      "error",
      "warning",
      "information",
      "hint",
      "error",
      "error",
    ])
  })
})

describe("formatReports", () => {
  test("returns nothing when no diagnostic has a requested severity", () => {
    const warning = { ...error(1), severity: "warning" as const }
    expect(
      formatReports([{ file: "a.ts", diagnostics: [warning] }], { severities: ["error"], max: 5, heading: "h" }),
    ).toBe(undefined)
  })

  test("groups by file and caps diagnostic lines but keeps every file heading", () => {
    const text = formatReports(
      [
        { file: "a.ts", diagnostics: [error(1), error(2)] },
        { file: "b.ts", diagnostics: [error(3, "Also broken")] },
      ],
      { severities: ["error"], max: 2, heading: "Fix these." },
    )
    expect(text).toBe(
      [
        "<diagnostics>",
        "Fix these.",
        "a.ts: 2 errors",
        "  1:1 error [typescript 2322]: Broken",
        "  2:1 error [typescript 2322]: Broken",
        "b.ts: 1 error",
        "(1 more not shown)",
        "</diagnostics>",
      ].join("\n"),
    )
  })
})
