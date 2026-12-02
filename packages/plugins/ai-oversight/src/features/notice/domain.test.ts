import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, stat } from "fs/promises"
import os from "os"
import path from "path"
import { appendRecord, readRecord } from "./adapters.js"
import { isAcknowledged, noticeMessage, noticeVersion, parseRecord } from "./domain.js"

const notice = { title: "Using AI", text: "Review what it writes.", required: true }

describe("notice", () => {
  test("its version follows the wording unless the administrator sets one", () => {
    expect(noticeVersion(notice)).toMatch(/^text-[0-9a-f]{12}$/)
    expect(noticeVersion(notice)).toBe(noticeVersion({ ...notice }))
    expect(noticeVersion({ ...notice, text: "Changed." })).not.toBe(noticeVersion(notice))
    expect(noticeVersion({ ...notice, policyUrl: "https://acme.example/ai" })).not.toBe(noticeVersion(notice))
    expect(noticeVersion({ ...notice, version: "2026-12" })).toBe("2026-12")
  })

  test("shows the policy link under the text", () => {
    expect(noticeMessage(notice)).toBe("Review what it writes.")
    expect(noticeMessage({ ...notice, policyUrl: "https://acme.example/ai" })).toBe(
      "Review what it writes.\n\nPolicy: https://acme.example/ai",
    )
  })
})

const ack = { time: "2026-12-02T10:00:00.000Z", user: "ana", host: "laptop", version: "v1", title: "Using AI" }

describe("record", () => {
  test("an acknowledgement counts for its user and version only", () => {
    expect(isAcknowledged([ack], "ana", "v1")).toBe(true)
    expect(isAcknowledged([ack], "ana", "v2")).toBe(false)
    expect(isAcknowledged([ack], "ion", "v1")).toBe(false)
  })

  test("lines that aren't acknowledgements are skipped", () => {
    expect(parseRecord(`${JSON.stringify(ack)}\n{"time":\nnot json\n\n`)).toEqual([ack])
  })

  const dirs: string[] = []
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  test("is appended to, readable by its owner only, and read back", async () => {
    const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "ai-oversight-")), "nested")
    dirs.push(path.dirname(dir))
    expect(await readRecord(dir)).toEqual([])
    const file = await appendRecord(dir, ack)
    await appendRecord(dir, { ...ack, version: "v2" })
    expect(await readRecord(dir)).toEqual([ack, { ...ack, version: "v2" }])
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600)
  })
})

describe("record access", () => {
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a record the user cannot read fails loudly rather than reading as empty",
    async () => {
      const { chmod } = await import("fs/promises")
      const dir = await mkdtemp(path.join(os.tmpdir(), "ai-oversight-"))
      try {
        const file = await appendRecord(dir, ack)
        await chmod(file, 0o000)
        await expect(readRecord(dir)).rejects.toThrow()
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  )
})
