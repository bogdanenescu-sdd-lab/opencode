import { describe, expect, test } from "bun:test"
import { covers, isKnownTool, parseToolRule, parseToolRules, toolsCoveredEntirely } from "./domain.js"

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

describe("parseToolRules", () => {
  test("turns a WebFetch domain rule into that host's origins and everything under them", () => {
    expect(parseToolRules("WebFetch(domain:docs.example.com)").map((rule) => rule.pattern)).toEqual([
      "https://docs.example.com",
      "https://docs.example.com/*",
      "http://docs.example.com",
      "http://docs.example.com/*",
    ])
  })

  test("keeps every other rule as it is", () => {
    expect(parseToolRules("Bash(git log:*)")).toEqual([parseToolRule("Bash(git log:*)")])
    expect(parseToolRules("WebFetch(https://example.com/*)")).toEqual([
      parseToolRule("WebFetch(https://example.com/*)"),
    ])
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

describe("covers URLs", () => {
  const covered = (text: string, url: string) => parseToolRules(text).some((rule) => covers(rule, "webfetch", url))

  test("a domain rule covers URLs on that host only", () => {
    expect(covered("WebFetch(domain:example.com)", "https://example.com")).toBe(true)
    expect(covered("WebFetch(domain:example.com)", "https://example.com/docs?page=2")).toBe(true)
    expect(covered("WebFetch(domain:example.com)", "http://example.com/")).toBe(true)
    expect(covered("WebFetch(domain:example.com)", "https://example.com.evil.test/")).toBe(false)
    expect(covered("WebFetch(domain:example.com)", "https://sub.example.com/")).toBe(false)
  })

  test("a URL pattern isn't matched inside another URL's path", () => {
    expect(covered("WebFetch(https://example.com/*)", "https://example.com/a")).toBe(true)
    expect(covered("WebFetch(https://example.com/*)", "https://evil.test/https://example.com/a")).toBe(false)
    expect(covered("WebFetch(domain:example.com)", "https://evil.test/https://example.com/a")).toBe(false)
  })
})

describe("toolsCoveredEntirely", () => {
  test("lists the tools whose every use a rule covers", () => {
    expect(toolsCoveredEntirely(["Write", "Bash(rm:*)", "WebFetch"].map(parseToolRule))).toEqual([
      "write",
      "edit",
      "patch",
    ])
  })
})
