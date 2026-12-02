import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { detectorNames } from "../features/pii/detectors.js"
import { parseSettings, readSettings, settingsPath } from "./settings.js"

const directory = await mkdtemp(path.join(os.tmpdir(), "data-protection-settings-"))
afterAll(() => rm(directory, { recursive: true, force: true }))

const all = [...detectorNames]

describe("parseSettings", () => {
  test("masks every kind by default", () => {
    expect(parseSettings("p", "{}")).toEqual({
      status: "on",
      path: "p",
      settings: { pii: { mode: "mask", detectors: all }, injection: { mode: "fence" } },
    })
  })

  test("reads a mode and a choice of kinds", () => {
    expect(parseSettings("p", `// warn only\n{ "pii": { "mode": "warn", "detectors": ["email", "iban"] }, }`)).toEqual({
      status: "on",
      path: "p",
      settings: { pii: { mode: "warn", detectors: ["email", "iban"] }, injection: { mode: "fence" } },
    })
  })

  test("removes no sessions unless a period is set, and reads one between 1 and 3650 days", () => {
    expect(parseSettings("p", "{}")).not.toMatchObject({ settings: { retention: {} } })
    expect(parseSettings("p", `{ "retention": { "sessionDays": 90 } }`)).toMatchObject({
      settings: { retention: { sessionDays: 90 } },
    })
    const invalid = parseSettings("p", `{ "retention": { "sessionDays": 0 } }`)
    expect(invalid.status === "on" && invalid.settings.retention).toBeUndefined()
  })

  test("reads what to do with injected instructions", () => {
    expect(parseSettings("p", `{ "injection": { "mode": "block" } }`)).toMatchObject({
      settings: { injection: { mode: "block" } },
    })
    expect(parseSettings("p", `{ "injection": { "mode": "quarantine" } }`)).toMatchObject({
      settings: { injection: { mode: "fence" } },
    })
  })

  test("masks everything, with a warning, when the file cannot be read as settings", () => {
    for (const text of ["{ broken", `{ "pii": { "mode": "redact" } }`, `{ "pii": { "detectors": ["passport"] } }`]) {
      const result = parseSettings("p", text)
      expect(result).toMatchObject({ status: "on", settings: { pii: { mode: "mask", detectors: all } } })
      expect(result.status === "on" && result.warning).toBeTruthy()
    }
  })
})

describe("settingsPath and readSettings", () => {
  test("sit beside OpenCode's system configuration, or name a trial file", async () => {
    expect([
      settingsPath({}, "darwin"),
      settingsPath({}, "linux"),
      settingsPath({ ProgramData: "D:\\P" }, "win32"),
    ]).toEqual([
      "/Library/Application Support/opencode/data-protection.jsonc",
      "/etc/opencode/data-protection.jsonc",
      "D:\\P\\opencode\\data-protection.jsonc",
    ])
    const file = path.join(directory, "data-protection.jsonc")
    await writeFile(file, "{}")
    expect(await readSettings({ OPENCODE_DATA_PROTECTION: path.join(directory, "none.jsonc") }, "linux")).toEqual({
      status: "off",
    })
    expect(await readSettings({ OPENCODE_DATA_PROTECTION: file }, "linux")).toMatchObject({ status: "on" })
  })
})

describe("the settings this fork ships", () => {
  test("mask every kind", async () => {
    const file = new URL("../../../../../compliance/data-protection.jsonc", import.meta.url).pathname
    expect(parseSettings(file, await Bun.file(file).text())).toEqual({
      status: "on",
      path: file,
      settings: { pii: { mode: "mask", detectors: all }, injection: { mode: "fence" } },
    })
  })
})
