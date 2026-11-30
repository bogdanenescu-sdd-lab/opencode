import { Effect } from "effect"
import type { CommandResult } from "./use-case.js"

/**
 * Runs a command in the project folder, and stops it after `timeoutMs` (or the input's own `timeoutMs`). It gets
 * `stdin` as its input when given, and none otherwise.
 */
export function spawnRunner(options: { readonly cwd: string; readonly timeoutMs: number }) {
  return (input: {
    readonly command: string
    readonly shell: "bash" | "powershell"
    readonly stdin?: string
    readonly timeoutMs?: number
  }) =>
    Effect.tryPromise(async (): Promise<CommandResult> => {
      const argv =
        input.shell === "powershell"
          ? ["pwsh", "-NoProfile", "-NonInteractive", "-Command", input.command]
          : ["bash", "-c", input.command]
      const child = Bun.spawn(argv, {
        cwd: options.cwd,
        stdin: input.stdin === undefined ? "ignore" : new Blob([input.stdin]),
        // Claude Code's hook commands find the project through this.
        env: { ...process.env, CLAUDE_PROJECT_DIR: options.cwd },
        stdout: "pipe",
        stderr: "pipe",
        timeout: input.timeoutMs ?? options.timeoutMs,
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      if (child.signalCode !== null)
        return {
          exitCode: exitCode === 0 ? 1 : exitCode,
          stdout,
          stderr: `stopped after ${input.timeoutMs ?? options.timeoutMs} ms`,
        }
      return { exitCode, stdout, stderr }
    })
}
