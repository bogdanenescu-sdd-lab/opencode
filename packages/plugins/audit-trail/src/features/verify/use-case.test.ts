import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { appendEntry, pruneFiles, type ChainState } from "../record/store.js"
import { verifyRecord } from "./use-case.js"

const root = await mkdtemp(path.join(os.tmpdir(), "audit-trail-verify-"))
afterAll(() => rm(root, { recursive: true, force: true }))

const day = Date.parse("2026-12-02T10:00:00Z")
const entry = (event: string, at: number) => ({ time: new Date(at).toISOString(), event, session: "abc" })

/** A record of three days written by one process, the way the plugin writes it. */
async function record(name: string) {
  const folder = path.join(root, name)
  const state: ChainState = { hash: "" }
  for (const offset of [0, 1, 2])
    for (const event of ["prompt", "model.request", "model.response"]) {
      const at = day + offset * 86_400_000
      await Effect.runPromise(appendEntry(folder, entry(event, at), at, "run1", state))
    }
  return folder
}

const file = (folder: string, date: string) => path.join(folder, `${date}-run1.jsonl`)
const verify = (folder: string) => Effect.runPromise(verifyRecord(folder))

describe("verifyRecord", () => {
  test("reports an untouched record as intact", async () => {
    expect(await verify(await record("intact"))).toEqual({ files: 3, entries: 9, problems: [] })
  })

  test("finds a changed line", async () => {
    const folder = await record("changed")
    const target = file(folder, "2026-12-03")
    await writeFile(target, (await readFile(target, "utf8")).replace('"event":"prompt"', '"event":"tool.call"'))
    expect((await verify(folder)).problems).toEqual([
      "2026-12-03-run1.jsonl line 2: does not match its hash, so it or a line before it was changed",
    ])
  })

  test("finds a removed line", async () => {
    const folder = await record("removed-line")
    const target = file(folder, "2026-12-02")
    const kept = (await readFile(target, "utf8")).trimEnd().split("\n").toSpliced(2, 1)
    await writeFile(target, `${kept.join("\n")}\n`)
    expect((await verify(folder)).problems[0]).toStartWith("2026-12-02-run1.jsonl line 3: does not match its hash")
  })

  test("finds a whole file removed by hand, but accepts one removed on schedule", async () => {
    const byHand = await record("removed-file")
    await rm(file(byHand, "2026-12-03"))
    expect((await verify(byHand)).problems).toEqual([
      "2026-12-04-run1.jsonl: follows 2026-12-03-run1.jsonl, which is missing and was not removed on schedule",
    ])

    const scheduled = await record("pruned")
    expect(await Effect.runPromise(pruneFiles(scheduled, day + 182 * 86_400_000, 180))).toBe(2)
    expect((await verify(scheduled)).problems).toEqual([])
  })

  test("finds lines cut from the end of a file, through the next file's link", async () => {
    // What is left of the file still chains correctly; only the next file remembers what followed.
    const folder = await record("truncated")
    const target = file(folder, "2026-12-02")
    const kept = (await readFile(target, "utf8")).trimEnd().split("\n").slice(0, 2)
    await writeFile(target, `${kept.join("\n")}\n`)
    expect((await verify(folder)).problems).toEqual([
      "2026-12-03-run1.jsonl: follows 2026-12-02-run1.jsonl, which no longer holds the line it followed",
    ])
  })

  test("finds the beginning of a file removed", async () => {
    const folder = await record("no-start")
    const target = file(folder, "2026-12-02")
    const [, ...rest] = (await readFile(target, "utf8")).trimEnd().split("\n")
    await writeFile(target, `${rest.join("\n")}\n`)
    expect((await verify(folder)).problems).toContain(
      "2026-12-02-run1.jsonl line 1: does not match its hash, so it or a line before it was changed",
    )
  })

  test("finds a line that is not JSON, and an edited retention log", async () => {
    const garbled = await record("garbled")
    await writeFile(file(garbled, "2026-12-04"), "not json\n", { flag: "a" })
    expect((await verify(garbled)).problems).toEqual(["2026-12-04-run1.jsonl line 5: is not a record line"])
    const listed = await record("array-line")
    await writeFile(file(listed, "2026-12-04"), "[1,2]\n", { flag: "a" })
    expect((await verify(listed)).problems).toEqual(["2026-12-04-run1.jsonl line 5: is not a record line"])

    const edited = await record("edited-retention")
    await Effect.runPromise(pruneFiles(edited, day + 181 * 86_400_000, 180))
    const log = path.join(edited, "retention.jsonl")
    await writeFile(log, (await readFile(log, "utf8")).replace("2026-12-02-run1", "2026-12-02-run9"))
    expect((await verify(edited)).problems).toEqual([
      "retention.jsonl line 1: does not match its hash, so it or a line before it was changed",
      "2026-12-03-run1.jsonl: follows 2026-12-02-run1.jsonl, which is missing and was not removed on schedule",
    ])
  })

  test("reports an empty or missing folder as an empty record", async () => {
    expect(await verify(path.join(root, "nothing"))).toEqual({ files: 0, entries: 0, problems: [] })
  })
})
