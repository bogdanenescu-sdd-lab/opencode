import { describe, expect, test } from "bun:test"
import { covers, isKnownTool, parseToolRule, toolsCoveredEntirely } from "./domain.js"

describe("parseToolRule", () => {
  test("maps Claude Code's tool names to OpenCode's permission actions", () => {
    expect(
      ["Read", "Write", "Edit", "Bash", "Grep", "Glob", "WebFetch", "Task", "TodoWrite"].map(
        (name) => parseToolRule(name).action,
      ),
    ).toEqual(["read", "edit", "edit", "shell", "grep", "glob", "webfetch", "subagent", "todo"])
  })

  test("reads a pattern, turning Claude Code's `:*` into a trailing wildcard", () => {
    expect(parseToolRule("Bash(git log:*)")).toEqual({
      action: "shell",
      pattern: "git log *",
      source: "Bash(git log:*)",
    })
    expect(parseToolRule("Read(src/**)")).toMatchObject({ action: "read", pattern: "src/*" })
    expect(parseToolRule("Bash(*)").pattern).toBeUndefined()
  })

  test("keeps an unknown name as an action of that name", () => {
    expect(parseToolRule("mcp__github__create_issue").action).toBe("mcp__github__create_issue")
    expect(isKnownTool("mcp__github__create_issue")).toBe(false)
    expect(isKnownTool("Bash(npm test)")).toBe(true)
  })
})

describe("covers", () => {
  test("a rule without a pattern covers every resource of its action only", () => {
    expect(covers(parseToolRule("Bash"), "shell", "anything")).toBe(true)
    expect(covers(parseToolRule("Bash"), "read", "anything")).toBe(false)
  })

  test("a command pattern covers that command and longer ones, not others", () => {
    const rule = parseToolRule("Bash(git log:*)")
    expect(covers(rule, "shell", "git log")).toBe(true)
    expect(covers(rule, "shell", "git log -5 --oneline")).toBe(true)
    expect(covers(rule, "shell", "git push")).toBe(false)
  })

  test("a relative path pattern also matches inside any folder", () => {
    const rule = parseToolRule("Read(src/**)")
    expect(covers(rule, "read", "src/app.ts")).toBe(true)
    expect(covers(rule, "read", "/home/me/repo/src/app.ts")).toBe(true)
    expect(covers(rule, "read", "/home/me/repo/test/app.ts")).toBe(false)
  })
})

describe("toolsCoveredEntirely", () => {
  test("lists the tools whose every use a rule covers", () => {
    expect(toolsCoveredEntirely(["Write", "Bash(rm:*)", "WebFetch"].map(parseToolRule))).toEqual([
      "write",
      "edit",
      "patch",
      "webfetch",
    ])
  })
})
