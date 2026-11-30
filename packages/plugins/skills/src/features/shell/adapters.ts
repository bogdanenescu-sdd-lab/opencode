import { Effect } from "effect"
import type { CommandResult } from "./use-case.js"

/** Runs a command in the project folder with no input, and stops it after `timeoutMs`. */
export function spawnRunner(options: { readonly cwd: string; readonly timeoutMs: number }) {
  return (input: { readonly command: string; readonly shell: "bash" | "powershell" }) =>
    Effect.tryPromise(async (): Promise<CommandResult> => {
      const argv =
        input.shell === "powershell"
          ? ["pwsh", "-NoProfile", "-NonInteractive", "-Command", input.command]
          : ["bash", "-c", input.command]
      const child = Bun.spawn(argv, {
        cwd: options.cwd,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: options.timeoutMs,
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      if (child.signalCode !== null)
        return { exitCode: exitCode === 0 ? 1 : exitCode, stdout, stderr: `stopped after ${options.timeoutMs} ms` }
      return { exitCode, stdout, stderr }
    })
}
