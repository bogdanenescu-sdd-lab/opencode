import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { fileOutputSource } from "./adapters.js"

const state = { directory: "" }
beforeEach(async () => {
  state.directory = await mkdtemp(path.join(tmpdir(), "monitor-source-"))
})
afterEach(() => rm(state.directory, { recursive: true, force: true }))

const read = (file: string, offset: number) => Effect.runPromise(fileOutputSource.read(file, offset))

describe("fileOutputSource", () => {
  test("reads only what was appended since the offset", async () => {
    const file = path.join(state.directory, "out.log")
    await writeFile(file, "one\n")
    const first = await read(file, 0)
    expect(first).toEqual({ text: "one\n", offset: 4 })
    await appendFile(file, "two\n")
    expect(await read(file, first.offset)).toEqual({ text: "two\n", offset: 8 })
    expect(await read(file, 8)).toEqual({ text: "", offset: 8 })
  })

  test("a missing file reads as empty", async () => {
    expect(await read(path.join(state.directory, "missing.log"), 0)).toEqual({ text: "", offset: 0 })
  })

  test("a truncated file is read again from the start", async () => {
    const file = path.join(state.directory, "out.log")
    await writeFile(file, "new\n")
    expect(await read(file, 100)).toEqual({ text: "new\n", offset: 4 })
  })
})
