import { describe, expect, test } from "bun:test"
import { Effect, Exit } from "effect"
import { expandToolContent } from "./tool-result.js"
import { runSkillCommands, type CommandResult } from "./use-case.js"

function fixture(results: Record<string, CommandResult>, options: { refuse?: string; enabled?: boolean } = {}) {
  const calls = {
    allowed: [] as string[],
    parts: [] as Array<ReadonlyArray<string>>,
    ran: [] as Array<[string, string]>,
  }
  const run = runSkillCommands(
    {
      allow: (input) =>
        input.command === options.refuse
          ? Effect.fail(new Error("denied"))
          : Effect.sync(() => {
              calls.allowed.push(input.command)
              calls.parts.push(input.parts)
            }),
      run: (input) =>
        Effect.sync(() => {
          calls.ran.push([input.command, input.shell])
          return results[input.command] ?? { exitCode: 0, stdout: "", stderr: "" }
        }),
    },
    { enabled: options.enabled ?? true, maxOutputChars: 50 },
  )
  return { run: (text: string) => Effect.runPromiseExit(run({ text, sessionID: "ses_1" })), calls }
}

describe("runSkillCommands", () => {
  test("asks permission for each command, runs it, and puts its output in place", async () => {
    const f = fixture({ "git branch --show-current": { exitCode: 0, stdout: "dev\n", stderr: "" } })
    const exit = await f.run("Branch: !`git branch --show-current`.")
    expect(exit).toEqual(Exit.succeed("Branch: dev."))
    expect(f.calls.allowed).toEqual(["git branch --show-current"])
    expect(f.calls.ran).toEqual([["git branch --show-current", "bash"]])
  })

  test("asks about each part of a compound command", async () => {
    const f = fixture({})
    await f.run("!`git status && rm -rf build`")
    expect(f.calls.parts).toEqual([["git status", "rm -rf build"]])
  })

  test("a refused command stops the skill before anything runs after it", async () => {
    const f = fixture({}, { refuse: "rm -rf build" })
    const exit = await f.run("!`rm -rf build` then !`ls`")
    expect(Exit.isFailure(exit)).toBe(true)
    expect(String(Exit.isFailure(exit) && exit.cause)).toContain("`rm -rf build` was not allowed")
    expect(f.calls.ran).toEqual([])
  })

  test("a command that exits with an error stops the skill and says why", async () => {
    const f = fixture({ "make check": { exitCode: 2, stdout: "", stderr: "no rule\n" } })
    const exit = await f.run("!`make check`")
    expect(String(Exit.isFailure(exit) && exit.cause)).toContain("`make check` exited with 2: no rule")
  })

  test("long output is cut", async () => {
    const f = fixture({ big: { exitCode: 0, stdout: "x".repeat(80), stderr: "" } })
    const exit = await f.run("!`big`")
    expect(exit).toEqual(Exit.succeed(`${"x".repeat(50)}\n… [30 more characters]`))
  })

  test("when turned off, nothing runs and each placeholder says so", async () => {
    const f = fixture({}, { enabled: false })
    const exit = await f.run("A !`date` B")
    expect(exit).toEqual(Exit.succeed("A [shell command not run: turned off in the skills plugin's options] B"))
    expect(f.calls.ran).toEqual([])
  })

  test("text without placeholders is returned as it is, with no permission asked", async () => {
    const f = fixture({})
    expect(await f.run("Just text with `code`.")).toEqual(Exit.succeed("Just text with `code`."))
    expect(f.calls.allowed).toEqual([])
  })
})

describe("expandToolContent", () => {
  const upper = (text: string) => Effect.succeed(text.toUpperCase())

  test("changes text parts and keeps other parts", async () => {
    const content: ReadonlyArray<{ type: string; text?: string; uri?: string; mime?: string }> = [
      { type: "text", text: "a" },
      { type: "file", uri: "file:///x", mime: "image/png" },
    ]
    expect(await Effect.runPromise(expandToolContent(content, upper, String))).toEqual([
      { type: "text", text: "A" },
      { type: "file", uri: "file:///x", mime: "image/png" },
    ])
    expect(await Effect.runPromise(expandToolContent("b", upper, String))).toBe("B")
    expect(await Effect.runPromise(expandToolContent(undefined, upper, String))).toBeUndefined()
  })

  test("a failure replaces the whole result with the reason", async () => {
    const fail = () => Effect.fail("boom")
    expect(await Effect.runPromise(expandToolContent([{ type: "text", text: "a" }], fail, (e) => `failed: ${e}`))).toBe(
      "failed: boom",
    )
  })
})
