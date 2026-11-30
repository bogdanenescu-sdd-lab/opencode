import { describe, expect, test } from "bun:test"
import { defaults, insideRoot, languageID, readSettings, serverFor } from "./settings.js"

describe("readSettings", () => {
  test("uses the TypeScript and Python servers by default", () => {
    expect(readSettings(undefined)).toEqual({ settings: defaults })
    expect(defaults.servers.map((server) => server.name)).toEqual(["typescript", "python"])
  })

  test("overrides, disables and adds servers", () => {
    const parsed = readSettings({
      servers: {
        typescript: { command: ["custom-ts", "--stdio"] },
        python: { disabled: true },
        go: { command: ["gopls"], extensions: [".go"] },
      },
      maxErrors: 3,
    })
    expect(parsed.warning).toBeUndefined()
    expect(parsed.settings.maxErrors).toBe(3)
    expect(parsed.settings.servers).toEqual([
      { name: "typescript", command: ["custom-ts", "--stdio"], extensions: defaults.servers[0].extensions },
      { name: "go", command: ["gopls"], extensions: [".go"] },
    ])
  })

  test("falls back to defaults with a warning on invalid options", () => {
    expect(readSettings({ servers: { go: { command: [] } } })).toEqual({
      settings: defaults,
      warning: "Ignoring invalid lsp plugin options",
    })
  })
})

describe("file helpers", () => {
  test("finds the server and language for a file", () => {
    expect(serverFor(defaults, "/p/src/App.TSX")?.name).toBe("typescript")
    expect(serverFor(defaults, "/p/main.py")?.name).toBe("python")
    expect(serverFor(defaults, "/p/README.md")).toBeUndefined()
    expect(languageID("/p/App.tsx")).toBe("typescriptreact")
    expect(languageID("/p/main.zig")).toBe("zig")
  })

  test("only files inside the project count", () => {
    expect(insideRoot("/p", "/p/src/a.ts")).toBe(true)
    expect(insideRoot("/p", "/p")).toBe(false)
    expect(insideRoot("/p", "/other/a.ts")).toBe(false)
    expect(insideRoot("/p", "/p-sibling/a.ts")).toBe(false)
  })
})
