import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { writeAnalyst } from "./src/features/analyst/agent.js"
import { registerCommands } from "./src/features/commands/register.js"
import { registerSkills } from "./src/features/skills/register.js"
import { registerTools } from "./src/features/tools/register.js"
import { processCli } from "./src/shared/cli.js"

// The project tool in OpenCode: slash commands for people, read-only tools for the model, the format skills, and the
// project-analyst agent (written into a project by /project-init and /project-adopt). Everything runs the installed
// `sdd-harness` command as a process of its own.
export default Plugin.define({
  id: "opencode.sdd-project",
  effect: Effect.fn("SddProject.plugin")(function* (ctx) {
    const cli = processCli()
    const cwd = ctx.location.directory
    yield* registerCommands(ctx.command, ctx.session, {
      cli,
      cwd,
      writeAnalyst,
      alive,
      signal: (pid) => {
        // A process that ended meanwhile is what was wanted.
        if (alive(pid)) process.kill(pid, "SIGTERM")
      },
      sleep: (ms) => Effect.promise(() => Bun.sleep(ms)),
    })
    yield* registerTools(ctx.tool, cli, cwd)
    yield* registerSkills(ctx.skill)
  }),
})

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
