import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { memoryServers } from "../../../test/memory-servers.js"
import { checkFiles } from "./use-case.js"

const run = (byFile: Parameters<typeof memoryServers>[0], paths: string[]) =>
  Effect.runPromise(checkFiles({ servers: memoryServers(byFile), root: "/project" }, paths))

describe("diagnostics tool", () => {
  test("includes warnings and resolves paths against the project", async () => {
    const text = await run(
      { "/project/src/a.ts": [{ line: 1, character: 1, severity: "warning", message: "Unused import." }] },
      ["src/a.ts"],
    )
    expect(text).toContain("src/a.ts: 1 warning")
  })

  test("says when files are clean, unsupported or outside the project", async () => {
    const text = await run({}, ["src/a.ts", "README.md", "../other/b.ts"])
    expect(text).toBe(
      [
        "No errors or warnings in src/a.ts.",
        "No language server is configured for: README.md.",
        "Only files inside the project are checked. Skipped: /other/b.ts.",
      ].join("\n\n"),
    )
  })
})
