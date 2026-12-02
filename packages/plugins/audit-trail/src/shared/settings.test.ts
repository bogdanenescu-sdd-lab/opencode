import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { parseSettings, readSettings, settingsPath } from "./settings.js"

const directory = await mkdtemp(path.join(os.tmpdir(), "audit-trail-settings-"))
afterAll(() => rm(directory, { recursive: true, force: true }))

const env = { HOME: "/home/ana" }

describe("parseSettings", () => {
  test("reads a commented settings file", () => {
    expect(
      parseSettings(
        "/etc/opencode/audit-trail.jsonc",
        `// Audit for team A\n{ "directory": "/var/log/opencode", "user": false, }`,
        env,
      ),
    ).toEqual({
      status: "on",
      path: "/etc/opencode/audit-trail.jsonc",
      settings: { directory: "/var/log/opencode", user: false, retentionDays: 180 },
    })
  })

  test("records to OpenCode's data folder, naming the user, by default", () => {
    expect(parseSettings("p", "{}", env)).toEqual({
      status: "on",
      path: "p",
      settings: { directory: "/home/ana/.local/share/opencode/audit", user: true, retentionDays: 180 },
    })
    expect(parseSettings("p", "{}", { XDG_DATA_HOME: "/data" })).toMatchObject({
      settings: { directory: "/data/opencode/audit" },
    })
  })

  test("keeps the record as many days as the settings say, between 1 and 3650", () => {
    expect(parseSettings("p", `{ "retentionDays": 365 }`, env)).toMatchObject({ settings: { retentionDays: 365 } })
    expect(parseSettings("p", `{ "retentionDays": 0 }`, env)).toMatchObject({ settings: { retentionDays: 180 } })
  })

  test("reads an export to a collector, filling in its defaults", () => {
    expect(
      parseSettings(
        "p",
        `{ "export": { "endpoint": "https://otel.example.eu", "headers": { "authorization": "Bearer {env:T}" } } }`,
        env,
      ),
    ).toMatchObject({
      settings: {
        export: {
          endpoint: "https://otel.example.eu",
          headers: { authorization: "Bearer {env:T}" },
          intervalSeconds: 5,
        },
      },
    })
    expect(parseSettings("p", "{}", env)).not.toMatchObject({ settings: { export: {} } })
  })

  test("still records, with the defaults and a warning, when the file cannot be read as settings", () => {
    const misspelt = parseSettings("p", `{ "directroy": "/tmp" }`, env)
    expect(misspelt).toMatchObject({ status: "on", settings: { directory: "/home/ana/.local/share/opencode/audit" } })
    expect(misspelt.status === "on" && misspelt.warning).toBeTruthy()
    expect(parseSettings("p", "{ broken", env)).toMatchObject({ status: "on", settings: { user: true } })
  })
})

describe("settingsPath", () => {
  test("sits beside OpenCode's system configuration, or names a trial file", () => {
    expect([
      settingsPath({}, "darwin"),
      settingsPath({}, "linux"),
      settingsPath({ ProgramData: "D:\\ProgramData" }, "win32"),
      settingsPath({ OPENCODE_AUDIT_TRAIL: " /tmp/trial.jsonc " }, "linux"),
    ]).toEqual([
      "/Library/Application Support/opencode/audit-trail.jsonc",
      "/etc/opencode/audit-trail.jsonc",
      "D:\\ProgramData\\opencode\\audit-trail.jsonc",
      "/tmp/trial.jsonc",
    ])
  })
})

describe("readSettings", () => {
  test("is off without a settings file, and on with one", async () => {
    const file = path.join(directory, "audit-trail.jsonc")
    await writeFile(file, `{ "directory": "${directory}/audit" }`)
    expect(await readSettings({ OPENCODE_AUDIT_TRAIL: path.join(directory, "missing.jsonc") }, "linux")).toEqual({
      status: "off",
    })
    expect(await readSettings({ OPENCODE_AUDIT_TRAIL: file }, "linux")).toMatchObject({
      status: "on",
      settings: { directory: `${directory}/audit` },
    })
  })
})

describe("the settings this fork ships", () => {
  test("turn the record on with the defaults", async () => {
    const file = new URL("../../../../../compliance/audit-trail.jsonc", import.meta.url).pathname
    expect(parseSettings(file, await Bun.file(file).text(), env)).toEqual({
      status: "on",
      path: file,
      settings: { directory: "/home/ana/.local/share/opencode/audit", user: true, retentionDays: 180 },
    })
  })
})
