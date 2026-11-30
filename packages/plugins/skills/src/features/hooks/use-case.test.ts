import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { parseSkill } from "../catalog/domain.js"
import { createSkillHooks } from "./use-case.js"

const skill = parseSkill({
  id: "guard",
  path: "/s/guard/SKILL.md",
  text: `---
hooks:
  PreToolUse:
    - matcher: Bash
      hooks: [{ type: command, command: pre }]
  PostToolUse:
    - hooks: [{ type: command, command: post }]
  UserPromptSubmit:
    - hooks: [{ type: command, command: prompt }]
  Stop:
    - hooks: [{ type: command, command: stop }]
  SessionStart:
    - hooks: [{ type: command, command: start }]
---
`,
})

/** Each command's exit code and output, and what each was given. */
function fixture(
  results: Record<string, { exitCode: number; stdout?: string; stderr?: string }>,
  denied: string[] = [],
) {
  const calls = { ran: [] as Array<{ command: string; stdin: unknown }>, warnings: [] as string[] }
  const hooks = createSkillHooks<string>(
    {
      allow: (input) => (denied.includes(input.command) ? Effect.fail(new Error("denied")) : Effect.void),
      run: (input) =>
        Effect.sync(() => {
          calls.ran.push({ command: input.command, stdin: JSON.parse(input.stdin) })
          const result = results[input.command] ?? { exitCode: 0 }
          return { exitCode: result.exitCode, stdout: result.stdout ?? "", stderr: result.stderr ?? "" }
        }),
      warn: (message) => Effect.sync(() => void calls.warnings.push(message)),
    },
    { cwd: "/repo", maxStopContinues: 2 },
  )
  return { hooks, calls, run: <A>(effect: Effect.Effect<A>) => Effect.runPromise(effect) }
}

describe("createSkillHooks", () => {
  test("nothing runs until the skill is loaded in the session", async () => {
    const f = fixture({})
    expect(await f.run(f.hooks.beforeTool("ses_1", "shell", {}))).toBeUndefined()
    expect(f.calls.ran).toEqual([])
  })

  test("PreToolUse runs for matching tools, with the tool's input, and exit 2 blocks", async () => {
    const f = fixture({ pre: { exitCode: 2, stderr: "no force pushes" } })
    f.hooks.activate("ses_1", skill)
    expect(await f.run(f.hooks.beforeTool("ses_1", "read", { path: "a" }))).toBeUndefined()
    expect(await f.run(f.hooks.beforeTool("ses_1", "shell", { command: "git push -f" }))).toBe("no force pushes")
    expect(f.calls.ran).toEqual([
      {
        command: "pre",
        stdin: {
          session_id: "ses_1",
          cwd: "/repo",
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
          tool_input: { command: "git push -f" },
        },
      },
    ])
  })

  test("a hook that isn't allowed, or fails another way, is reported and doesn't block", async () => {
    const denied = fixture({}, ["pre"])
    denied.hooks.activate("ses_1", skill)
    expect(await denied.run(denied.hooks.beforeTool("ses_1", "shell", {}))).toBeUndefined()
    expect(denied.calls.warnings).toEqual(['Skill "guard": the PreToolUse hook `pre` was not allowed to run.'])
    const failing = fixture({ pre: { exitCode: 1, stderr: "oops" } })
    failing.hooks.activate("ses_1", skill)
    expect(await failing.run(failing.hooks.beforeTool("ses_1", "shell", {}))).toBeUndefined()
    expect(failing.calls.warnings).toEqual(['Skill "guard": the PreToolUse hook `pre` exited with 1: oops'])
  })

  test("PostToolUse feedback and UserPromptSubmit output come back", async () => {
    const f = fixture({
      post: { exitCode: 2, stderr: "tests now fail" },
      prompt: { exitCode: 0, stdout: "branch: dev" },
    })
    f.hooks.activate("ses_1", skill)
    expect(await f.run(f.hooks.afterTool("ses_1", "edit", { path: "a" }, "done"))).toBe("tests now fail")
    expect(await f.run(f.hooks.promptSubmitted("ses_1", "hi"))).toBe("branch: dev")
  })

  test("Stop keeps the session going only a few times in a row, until the user's next message", async () => {
    const f = fixture({ stop: { exitCode: 2, stderr: "run the tests first" } })
    f.hooks.activate("ses_1", skill)
    expect(await f.run(f.hooks.stopping("ses_1"))).toBe("run the tests first")
    expect(await f.run(f.hooks.stopping("ses_1"))).toBe("run the tests first")
    expect(await f.run(f.hooks.stopping("ses_1"))).toBeUndefined()
    await f.run(f.hooks.promptSubmitted("ses_1", "ok"))
    expect(await f.run(f.hooks.stopping("ses_1"))).toBe("run the tests first")
  })

  test("names the events it doesn't run", () => {
    expect(fixture({}).hooks.unsupported(skill)).toEqual(["SessionStart"])
  })
})
