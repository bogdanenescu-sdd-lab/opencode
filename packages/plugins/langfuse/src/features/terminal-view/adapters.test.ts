import { describe, expect, test } from "bun:test"
import { openCommand, openUrl } from "./adapters.js"

describe("openCommand", () => {
  test("uses the browser opener of each system, with the address as a single argument", () => {
    const url = "http://localhost:3000/project/p1/traces/abc?x=1&y=2"
    expect(openCommand(url, "darwin")).toEqual(["open", url])
    expect(openCommand(url, "linux")).toEqual(["xdg-open", url])
    expect(openCommand(url, "win32")).toEqual(["cmd", "/c", "start", "", url])
  })
})

describe("openUrl", () => {
  test("refuses anything that is not a web address, without starting a program", async () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "ssh://host", "not a url", "", "/relative/path"])
      expect(await openUrl(url)).toBe(false)
  })
})
