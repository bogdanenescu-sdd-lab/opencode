import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { sha256Hex } from "./domain.js"
import { createRemoteSkills } from "./use-case.js"

const source = "https://skills.example.com/team"
const encode = (text: string) => new TextEncoder().encode(text)

/** A web server in memory: each file has a body and an ETag that changes with it. */
function fixture(maxFileBytes = 10_000) {
  const files = new Map<string, string>()
  const calls = {
    fetched: [] as Array<[string, string | undefined]>,
    stored: [] as Array<[string, string[]]>,
    warnings: [] as string[],
  }
  const etag = (text: string) => `"${sha256Hex(encode(text)).slice(0, 8)}"`
  const remote = createRemoteSkills(
    {
      fetch: (url, previous) =>
        Effect.suspend(() => {
          calls.fetched.push([url, previous])
          const text = files.get(url)
          if (text === undefined) return Effect.fail(new Error(`${url} answered HTTP 404`))
          if (previous === etag(text)) return Effect.succeed({ status: 304, etag: previous, body: new Uint8Array() })
          return Effect.succeed({ status: 200, etag: etag(text), body: encode(text) })
        }),
      store: (_, name, stored) =>
        Effect.sync(() => {
          calls.stored.push([name, [...stored.keys()]])
          return `/cache/${name}`
        }),
      warn: (message) => Effect.sync(() => void calls.warnings.push(message)),
    },
    { sources: [source], maxFiles: 10, maxFileBytes },
  )
  const index = (skills: unknown) => files.set(`${source}/index.json`, JSON.stringify({ skills }))
  return { files, calls, remote, index, refresh: () => Effect.runPromise(remote.refresh()) }
}

describe("createRemoteSkills", () => {
  test("loads each skill and reads its SKILL.md", async () => {
    const f = fixture()
    f.index([{ name: "deploy", files: ["SKILL.md"] }])
    f.files.set(`${source}/deploy/SKILL.md`, "---\ndescription: Deploys.\n---\nDeploy it.\n")
    expect(await f.refresh()).toBe(true)
    expect(f.remote.found()).toMatchObject([
      { id: "deploy", description: "Deploys.", path: "/cache/deploy/SKILL.md", content: "Deploy it.\n" },
    ])
  })

  test("an unchanged index and files are not downloaded or stored again", async () => {
    const f = fixture()
    f.index([{ name: "deploy", files: ["SKILL.md"] }])
    f.files.set(`${source}/deploy/SKILL.md`, "Deploy it.\n")
    await f.refresh()
    expect(await f.refresh()).toBe(false)
    expect(f.calls.stored).toHaveLength(1)
    expect(f.calls.fetched.slice(-2).every(([, etag]) => etag !== undefined)).toBe(true)
  })

  test("a skill without a version is still updated when its file changes", async () => {
    const f = fixture()
    f.index([{ name: "deploy", files: ["SKILL.md"] }])
    f.files.set(`${source}/deploy/SKILL.md`, "Old.\n")
    await f.refresh()
    f.files.set(`${source}/deploy/SKILL.md`, "New.\n")
    expect(await f.refresh()).toBe(true)
    expect(f.remote.found()[0].content).toBe("New.\n")
  })

  test("a file that doesn't match its sha256 is refused, and the last good copy is kept", async () => {
    const f = fixture()
    f.files.set(`${source}/deploy/SKILL.md`, "Good.\n")
    f.index([{ name: "deploy", files: [{ path: "SKILL.md", sha256: sha256Hex(encode("Good.\n")) }] }])
    await f.refresh()
    f.files.set(`${source}/deploy/SKILL.md`, "Tampered.\n")
    expect(await f.refresh()).toBe(false)
    expect(f.remote.found()[0].content).toBe("Good.\n")
    expect(f.calls.warnings.at(-1)).toContain("SKILL.md does not match its sha256; keeping the last good copy.")
  })

  test("a file over the size limit is refused", async () => {
    const f = fixture(10)
    f.index([{ name: "big", files: ["SKILL.md"] }])
    f.files.set(`${source}/big/SKILL.md`, "x".repeat(11))
    expect(await f.refresh()).toBe(false)
    expect(f.remote.found()).toEqual([])
    expect(f.calls.warnings.at(-1)).toContain("SKILL.md is larger than 10 bytes")
  })

  test("a skill gone from the index is dropped", async () => {
    const f = fixture()
    f.index([{ name: "deploy", files: ["SKILL.md"] }])
    f.files.set(`${source}/deploy/SKILL.md`, "Deploy.\n")
    await f.refresh()
    f.index([])
    expect(await f.refresh()).toBe(true)
    expect(f.remote.found()).toEqual([])
  })

  test("an index that can't be read is reported, not thrown", async () => {
    const f = fixture()
    f.files.set(`${source}/index.json`, "{ not json")
    expect(await f.refresh()).toBe(false)
    expect(f.calls.warnings).toEqual([`Web skills from ${source} could not be checked: index.json is not valid JSON`])
  })
})
