// The project tool, `sdd-harness`, run as a process of its own: the plugin never loads the engine, so a build never
// runs inside the OpenCode server (sdd-harness/BACKLOG.md, rule 7). install-sdd.sh --project installs the command next
// to `opencode`.

import { spawn } from "node:child_process"
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { Effect } from "effect"

export interface Done {
  readonly code: number
  /** stdout and stderr together, for showing a person. */
  readonly out: string
  /** stdout alone, for reading what a command prints as JSON. */
  readonly stdout: string
}

export interface ProjectCli {
  /** Runs `sdd-harness <args>` in the folder and waits; out is stdout and stderr together. */
  readonly run: (args: readonly string[], cwd: string) => Effect.Effect<Done>
  /** Starts `sdd-harness <args>` detached, output to `log`; the process's id. */
  readonly start: (args: readonly string[], cwd: string, log: string) => Effect.Effect<number>
}

export const NOT_INSTALLED =
  "The project tool (sdd-harness) is not installed. Install it with this fork's installer: install-sdd.sh --project (install-sdd.ps1 -Project on Windows)."

/** `SDD_PROJECT_CLI`, then `sdd-harness` on PATH, then the installer's folder. Undefined when none exists. */
export function locate(env: Record<string, string | undefined> = process.env) {
  if (env.SDD_PROJECT_CLI) return existsSync(env.SDD_PROJECT_CLI) ? env.SDD_PROJECT_CLI : undefined
  const name = process.platform === "win32" ? "sdd-harness.cmd" : "sdd-harness"
  const onPath = (env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((folder) => path.join(folder, name))
    .find((file) => existsSync(file))
  if (onPath) return onPath
  const installed = path.join(homedir(), ".opencode", "bin", name)
  return existsSync(installed) ? installed : undefined
}

export function processCli(binary: string | undefined = locate()): ProjectCli {
  return {
    run: (args, cwd) =>
      Effect.promise(async () => {
        if (!binary) return { code: 127, out: NOT_INSTALLED, stdout: "" }
        const child = Bun.spawn([binary, ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
        const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
        return { code, out: `${stdout}${stderr}`.trimEnd(), stdout }
      }),
    start: (args, cwd, log) =>
      Effect.sync(() => {
        if (!binary) return 0
        mkdirSync(path.dirname(log), { recursive: true })
        const out = openSync(log, "a")
        // Detached, in a session of its own: the build outlives this OpenCode session, and /project-stop signals it.
        const child = spawn(binary, [...args], { cwd, stdio: ["ignore", out, out], detached: true })
        child.unref()
        closeSync(out)
        return child.pid ?? 0
      }),
  }
}
