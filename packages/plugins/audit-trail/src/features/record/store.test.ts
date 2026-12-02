import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, stat } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { appendEntry, dayFile } from "./store.js"

const directory = await mkdtemp(path.join(os.tmpdir(), "audit-trail-store-"))
afterAll(() => rm(directory, { recursive: true, force: true }))

const at = Date.parse("2026-12-02T23:59:59Z")
const entry = (event: string) => ({ time: new Date(at).toISOString(), event, session: "abc" })

describe("dayFile", () => {
  test("is the UTC day's file", () => {
    expect([dayFile("/a", at), dayFile("/a", at + 1_000)]).toEqual(["/a/2026-12-02.jsonl", "/a/2026-12-03.jsonl"])
  })
})

describe("appendEntry", () => {
  test("creates the folder and adds one JSON line per entry, keeping earlier lines", async () => {
    const folder = path.join(directory, "audit")
    await Effect.runPromise(
      appendEntry(folder, entry("prompt"), at).pipe(Effect.andThen(appendEntry(folder, entry("model.request"), at))),
    )
    const lines = (await readFile(dayFile(folder, at), "utf8")).trimEnd().split("\n")
    expect(lines.map((line) => JSON.parse(line).event)).toEqual(["prompt", "model.request"])
  })

  test.skipIf(process.platform === "win32")("keeps the folder and files to their owner", async () => {
    const folder = path.join(directory, "private")
    await Effect.runPromise(appendEntry(folder, entry("prompt"), at))
    expect([(await stat(folder)).mode & 0o777, (await stat(dayFile(folder, at))).mode & 0o777]).toEqual([0o700, 0o600])
  })

  test("fails, rather than losing the entry quietly, when the folder cannot be created", async () => {
    const blocker = path.join(directory, "a-file")
    await Bun.write(blocker, "")
    const error = await Effect.runPromise(Effect.flip(appendEntry(path.join(blocker, "audit"), entry("prompt"), at)))
    expect(error).toBeInstanceOf(Error)
  })
})
