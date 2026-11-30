import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { spawnRunner } from "./adapters.js"

// Real processes: one each for output, an error exit and the time limit.
describe.skipIf(process.platform === "win32")("spawnRunner", () => {
  const run = (command: string, timeoutMs = 10_000) =>
    Effect.runPromise(spawnRunner({ cwd: import.meta.dir, timeoutMs })({ command, shell: "bash" }))

  test("returns the output, run in the given folder", async () => {
    expect(await run('echo hi; basename "$PWD"')).toEqual({ exitCode: 0, stdout: "hi\nshell\n", stderr: "" })
  })

  test("returns the exit code and error output", async () => {
    expect(await run("echo oops >&2; exit 3")).toEqual({ exitCode: 3, stdout: "", stderr: "oops\n" })
  })

  test("gives the command its input, and the project folder", async () => {
    const result = await Effect.runPromise(
      spawnRunner({ cwd: import.meta.dir, timeoutMs: 10_000 })({
        command: 'cat; echo " $CLAUDE_PROJECT_DIR" | xargs basename',
        shell: "bash",
        stdin: '{"tool_name":"Bash"}',
      }),
    )
    expect(result.stdout).toBe('{"tool_name":"Bash"}shell\n')
  })

  test("stops a command that runs too long", async () => {
    const result = await run("sleep 5", 200)
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr).toBe("stopped after 200 ms")
  })
})
