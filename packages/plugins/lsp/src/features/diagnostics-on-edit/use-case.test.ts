import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { memoryServers } from "../../../test/memory-servers.js"
import type { Diagnostic } from "../../shared/diagnostic.js"
import { heading } from "./domain.js"
import { reportAfterEdit } from "./use-case.js"

const typeError: Diagnostic = {
  line: 2,
  character: 7,
  severity: "error",
  message: "Type 'string' is not assignable to type 'number'.",
}
const warning: Diagnostic = { line: 1, character: 1, severity: "warning", message: "Unused import." }

const run = (byFile: Parameters<typeof memoryServers>[0], files: string[]) =>
  Effect.runPromise(reportAfterEdit({ servers: memoryServers(byFile), root: "/project", maxErrors: 10 }, files))

describe("reportAfterEdit", () => {
  test("reports only errors, with paths relative to the project", async () => {
    const report = await run({ "/project/src/a.ts": [warning, typeError] }, ["/project/src/a.ts"])
    expect(report).toContain(heading)
    expect(report).toContain("src/a.ts: 1 error")
    expect(report).toContain("2:7 error: Type 'string' is not assignable")
    expect(report).not.toContain("Unused import")
  })

  test("adds nothing for a clean file, a file without a server, or a file outside the project", async () => {
    expect(await run({ "/project/a.ts": [warning] }, ["/project/a.ts"])).toBeUndefined()
    expect(await run({}, ["/project/README.md"])).toBeUndefined()
    expect(await run({ "/elsewhere/a.ts": [typeError] }, ["/elsewhere/a.ts"])).toBeUndefined()
  })

  test("a failing server never fails the edit", async () => {
    expect(await run({ "/project/a.ts": "fail" }, ["/project/a.ts"])).toBeUndefined()
  })
})
