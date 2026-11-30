import { describe, expect, test } from "bun:test"
import { parseSkill } from "../catalog/domain.js"
import { hookInput, matchesTool, outcomeOf } from "./domain.js"

const rule = (matcher?: string) => ({
  event: "PreToolUse",
  command: "x",
  ...(matcher === undefined ? {} : { matcher }),
})

describe("reading hooks from a skill", () => {
  test("reads Claude Code's format, with the timeout in seconds", () => {
    const spec = parseSkill({
      id: "guard",
      path: "/s/guard/SKILL.md",
      text: `---
hooks:
  PreToolUse:
    - matcher: "Bash|Write"
      hooks:
        - type: command
          command: ./check.sh
          timeout: 5
  Stop:
    - hooks:
        - type: command
          command: ./verify.sh
---
`,
    })
    expect(spec.hookRules).toEqual([
      { event: "PreToolUse", matcher: "Bash|Write", command: "./check.sh", timeoutMs: 5_000 },
      { event: "Stop", command: "./verify.sh" },
    ])
    expect(spec.issues).toEqual([])
  })

  test("reports entries in another shape and keeps the rest", () => {
    const spec = parseSkill({
      id: "odd",
      path: "/s/odd/SKILL.md",
      text: "---\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: prompt\n          prompt: x\n        - type: command\n          command: ok\n  Stop: nope\n---\n",
    })
    expect(spec.hookRules).toEqual([{ event: "PreToolUse", command: "ok" }])
    expect(spec.issues).toEqual([
      'a "hooks.PreToolUse" hook should be { type: command, command }',
      '"hooks.Stop" should be a list',
    ])
  })
})

describe("matchesTool", () => {
  test("matches Claude Code's tool names and OpenCode's", () => {
    expect(matchesTool(rule("Bash"), "shell")).toBe(true)
    expect(matchesTool(rule("Edit|Write"), "patch")).toBe(true)
    expect(matchesTool(rule("read"), "read")).toBe(true)
    expect(matchesTool(rule("Bash"), "read")).toBe(false)
  })

  test("no matcher, an empty one or * matches everything, and a broken one nothing", () => {
    expect([matchesTool(rule(), "read"), matchesTool(rule(""), "read"), matchesTool(rule("*"), "read")]).toEqual([
      true,
      true,
      true,
    ])
    expect(matchesTool(rule("(["), "read")).toBe(false)
  })
})

describe("hookInput and outcomeOf", () => {
  test("gives a hook Claude Code's field names", () => {
    expect(
      JSON.parse(
        hookInput({
          event: "PreToolUse",
          sessionID: "ses_1",
          cwd: "/repo",
          tool: "shell",
          toolInput: { command: "ls" },
        }),
      ),
    ).toEqual({
      session_id: "ses_1",
      cwd: "/repo",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    })
  })

  test("0 is success, 2 blocks, anything else is an error", () => {
    expect([outcomeOf(0), outcomeOf(2), outcomeOf(1), outcomeOf(127)]).toEqual(["ok", "block", "error", "error"])
  })
})
