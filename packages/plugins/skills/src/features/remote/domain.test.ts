import { describe, expect, test } from "bun:test"
import { readIndex, safePath, sha256Hex } from "./domain.js"

const base = "https://skills.example.com/team"
const digest = sha256Hex(new TextEncoder().encode("x"))
const read = (skills: unknown) => readIndex({ skills }, base, { maxFiles: 3 })

describe("readIndex", () => {
  test("gives each file its address under the skill's folder, with its digest", () => {
    expect(
      read([
        { name: "deploy", version: "2", files: [{ path: "SKILL.md", sha256: digest.toUpperCase() }, "scripts/run.sh"] },
        { name: "lint", files: ["lint.md"], sha256: { "lint.md": digest } },
      ]),
    ).toEqual({
      ok: true,
      skipped: [],
      skills: [
        {
          name: "deploy",
          version: "2",
          files: [
            { path: "SKILL.md", url: "https://skills.example.com/team/deploy/SKILL.md", sha256: digest },
            { path: "scripts/run.sh", url: "https://skills.example.com/team/deploy/scripts/run.sh" },
          ],
        },
        {
          name: "lint",
          files: [{ path: "lint.md", url: "https://skills.example.com/team/lint/lint.md", sha256: digest }],
        },
      ],
    })
  })

  test("skips skills that could leave their folder or site, lack a manifest, have a bad digest or too many files", () => {
    const result = read([
      { name: "..", files: ["SKILL.md"] },
      { name: "up", files: ["SKILL.md", "../../evil.sh"] },
      { name: "away", files: ["SKILL.md", "//evil.example.com/x"] },
      { name: "scheme", files: ["SKILL.md", "https://evil.example.com/x"] },
      { name: "nomanifest", files: ["notes.md"] },
      { name: "baddigest", files: [{ path: "SKILL.md", sha256: "abc" }] },
      { name: "many", files: ["SKILL.md", "a", "b", "c"] },
      { name: "fine", files: ["SKILL.md"] },
    ])
    expect(result.ok && result.skipped).toEqual(["..", "up", "away", "scheme", "nomanifest", "baddigest", "many"])
    expect(result.ok && result.skills.map((skill) => skill.name)).toEqual(["fine"])
  })

  test("something that isn't an index is an error", () => {
    expect(readIndex({ skills: "no" }, base, { maxFiles: 3 }).ok).toBe(false)
  })
})

describe("safePath", () => {
  test("allows plain relative paths only", () => {
    expect(["SKILL.md", "scripts/run.sh", "a/b/c.txt"].every(safePath)).toBe(true)
    expect(["", "/etc/passwd", "../x", "a/../../x", "a\\b", "x?y", "%2e%2e/x", "file:x"].some(safePath)).toBe(false)
  })
})
