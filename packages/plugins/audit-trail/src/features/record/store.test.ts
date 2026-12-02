import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { genesis, hashLine } from "./chain.js"
import { appendEntry, lastHash, pruneFiles, type ChainState } from "./store.js"

const root = await mkdtemp(path.join(os.tmpdir(), "audit-trail-store-"))
afterAll(() => rm(root, { recursive: true, force: true }))

const at = Date.parse("2026-12-02T23:59:59Z")
const entry = (event: string, time = at) => ({ time: new Date(time).toISOString(), event, session: "abc" })
const lines = async (file: string) =>
  (await readFile(file, "utf8"))
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>)

describe("appendEntry", () => {
  test("starts a process's file with chain.start and links every line to the one before", async () => {
    const folder = path.join(root, "chain")
    const state: ChainState = { hash: "" }
    await Effect.runPromise(
      appendEntry(folder, entry("prompt"), at, "run1", state).pipe(
        Effect.andThen(appendEntry(folder, entry("model.request"), at, "run1", state)),
      ),
    )
    const written = await lines(path.join(folder, "2026-12-02-run1.jsonl"))
    expect(written.map((line) => line.event)).toEqual(["chain.start", "prompt", "model.request"])
    const previous = [genesis, written[0]?.hash, written[1]?.hash]
    for (const [index, line] of written.entries()) {
      const { hash, ...content } = line
      expect(hash).toBe(hashLine(String(previous[index]), content))
    }
    expect(state.hash).toBe(String(written[2]?.hash))
  })

  test("starts a new file on a new day, naming the newest other file and its latest hash", async () => {
    const folder = path.join(root, "days")
    const state: ChainState = { hash: "" }
    await Effect.runPromise(appendEntry(folder, entry("prompt"), at, "run1", state))
    const yesterday = state.hash
    await Effect.runPromise(appendEntry(folder, entry("prompt", at + 1_000), at + 1_000, "run1", state))
    expect((await lines(path.join(folder, "2026-12-03-run1.jsonl")))[0]).toMatchObject({
      event: "chain.start",
      previousFile: "2026-12-02-run1.jsonl",
      previousHash: yesterday,
    })
  })

  test("links to the latest day when earlier files share its modification time", async () => {
    // Files written within one clock tick look equally new; a coarse filesystem clock makes that common.
    const folder = path.join(root, "same-time")
    const state: ChainState = { hash: "" }
    for (const offset of [0, 1]) {
      const time = at + offset * 86_400_000
      await Effect.runPromise(appendEntry(folder, entry("prompt", time), time, "run1", state))
    }
    const latest = state.hash
    const now = new Date()
    for (const name of await readdir(folder)) await utimes(path.join(folder, name), now, now)
    const time = at + 2 * 86_400_000
    await Effect.runPromise(appendEntry(folder, entry("prompt", time), time, "run1", state))
    expect((await lines(path.join(folder, "2026-12-04-run1.jsonl")))[0]).toMatchObject({
      previousFile: "2026-12-03-run1.jsonl",
      previousHash: latest,
    })
  })

  test("gives each process its own file, so two OpenCode processes never interleave lines", async () => {
    const folder = path.join(root, "processes")
    await Effect.runPromise(appendEntry(folder, entry("prompt"), at, "aaa", { hash: "" }))
    await Effect.runPromise(appendEntry(folder, entry("prompt"), at, "bbb", { hash: "" }))
    expect((await readdir(folder)).toSorted()).toEqual(["2026-12-02-aaa.jsonl", "2026-12-02-bbb.jsonl"])
    expect((await lines(path.join(folder, "2026-12-02-bbb.jsonl")))[0]).toMatchObject({
      previousFile: "2026-12-02-aaa.jsonl",
    })
  })

  test.skipIf(process.platform === "win32")("keeps the folder and files to their owner", async () => {
    const folder = path.join(root, "private")
    await Effect.runPromise(appendEntry(folder, entry("prompt"), at, "run1", { hash: "" }))
    expect([
      (await stat(folder)).mode & 0o777,
      (await stat(path.join(folder, "2026-12-02-run1.jsonl"))).mode & 0o777,
    ]).toEqual([0o700, 0o600])
  })

  test("fails, rather than losing the entry quietly, when the folder cannot be created", async () => {
    const blocker = path.join(root, "a-file")
    await writeFile(blocker, "")
    const error = await Effect.runPromise(
      Effect.flip(appendEntry(path.join(blocker, "audit"), entry("prompt"), at, "run1", { hash: "" })),
    )
    expect(error).toBeInstanceOf(Error)
  })
})

describe("lastHash", () => {
  test("is the genesis hash for a missing, empty or damaged file", async () => {
    const damaged = path.join(root, "damaged.jsonl")
    await writeFile(damaged, '{"event":"prompt","ha')
    const empty = path.join(root, "empty.jsonl")
    await writeFile(empty, "")
    expect([await lastHash(path.join(root, "none.jsonl")), await lastHash(empty), await lastHash(damaged)]).toEqual([
      genesis,
      genesis,
      genesis,
    ])
  })
})

describe("pruneFiles", () => {
  test("removes day files past retention, logging each with its latest hash first, and keeps the rest", async () => {
    const folder = path.join(root, "prune")
    const old = Date.parse("2026-05-01T10:00:00Z")
    await Effect.runPromise(appendEntry(folder, entry("prompt", old), old, "run1", { hash: "" }))
    const oldHash = await lastHash(path.join(folder, "2026-05-01-run1.jsonl"))
    await Effect.runPromise(appendEntry(folder, entry("prompt"), at, "run1", { hash: "" }))
    await writeFile(path.join(folder, "notes.txt"), "not part of the record")
    await utimes(path.join(folder, "notes.txt"), new Date(old), new Date(old))

    expect(await Effect.runPromise(pruneFiles(folder, at, 180))).toBe(1)
    expect((await readdir(folder)).toSorted()).toEqual(["2026-12-02-run1.jsonl", "notes.txt", "retention.jsonl"])
    expect((await lines(path.join(folder, "retention.jsonl")))[0]).toMatchObject({
      event: "file.removed",
      file: "2026-05-01-run1.jsonl",
      lastHash: oldHash,
    })
    expect(await Effect.runPromise(pruneFiles(folder, at, 180))).toBe(0)
  })
})
