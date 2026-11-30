import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Effect, Exit } from "effect"
import { diskStore, httpFetch } from "./adapters.js"

const cache = mkdtempSync(path.join(tmpdir(), "skills-remote-"))
const server = Bun.serve({
  port: 0,
  fetch: (request) => {
    if (new URL(request.url).pathname === "/missing") return new Response("no", { status: 404 })
    if (request.headers.get("if-none-match") === '"v1"')
      return new Response(null, { status: 304, headers: { etag: '"v1"' } })
    return new Response("hello", { headers: { etag: '"v1"' } })
  },
})
afterAll(() => {
  server.stop(true)
  rmSync(cache, { recursive: true, force: true })
})

describe("httpFetch", () => {
  const get = httpFetch({ timeoutMs: 5_000 })

  test("returns the body and ETag, then 304 when it still matches", async () => {
    const first = await Effect.runPromise(get(`${server.url}file`))
    expect([first.status, first.etag, new TextDecoder().decode(first.body)]).toEqual([200, '"v1"', "hello"])
    const again = await Effect.runPromise(get(`${server.url}file`, '"v1"'))
    expect([again.status, again.body.byteLength]).toEqual([304, 0])
  })

  test("fails on other statuses", async () => {
    expect(Exit.isFailure(await Effect.runPromiseExit(get(`${server.url}missing`)))).toBe(true)
  })
})

describe("diskStore", () => {
  test("writes a skill's files, and replaces the old ones as a whole", async () => {
    const store = diskStore(cache)
    const files = (text: string) =>
      new Map([
        ["SKILL.md", new TextEncoder().encode(text)],
        ["scripts/a.sh", new Uint8Array([1])],
      ])
    const folder = await Effect.runPromise(store("https://x/team", "deploy", files("one")))
    expect(readFileSync(path.join(folder, "SKILL.md"), "utf8")).toBe("one")
    expect(existsSync(path.join(folder, "scripts/a.sh"))).toBe(true)
    await Effect.runPromise(store("https://x/team", "deploy", new Map([["SKILL.md", new TextEncoder().encode("two")]])))
    expect(readFileSync(path.join(folder, "SKILL.md"), "utf8")).toBe("two")
    expect(existsSync(path.join(folder, "scripts/a.sh"))).toBe(false)
    // No staging or old folders are left behind.
    expect(readdirSync(path.dirname(folder))).toEqual(["deploy"])
  })
})
