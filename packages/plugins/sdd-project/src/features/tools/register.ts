// The model's tools: each runs one read-only `sdd-harness` subcommand (catalog.ts) and returns what it printed. None
// approves, starts, stops, unblocks or changes anything (sdd-harness/BACKLOG.md, rule 6).

import type { Plugin } from "@opencode/plugin/effect"
import { Effect, Schema } from "effect"
import { TOOLS, type ToolName } from "../../shared/catalog.js"
import type { ProjectCli } from "../../shared/cli.js"

const INPUTS = {
  project_status: Schema.Struct({}),
  project_validate: Schema.Struct({}),
  project_plan: Schema.Struct({}),
  project_prompt: Schema.Struct({
    task: Schema.String.annotate({ description: "The task's id, as in the backlog (e.g. LVE-02)" }),
    mode: Schema.optionalKey(Schema.Literals(["implement", "fix", "diagnose", "split", "test-first"])).annotate({
      description: "Which attempt's instructions (default: the next one)",
    }),
  }),
} as const

/** The `sdd-harness` arguments a tool call runs. */
export function toolArgs(name: ToolName, input: Record<string, unknown>): string[] {
  const { subcommand } = TOOLS[name]
  if (name === "project_prompt") return [subcommand, String(input.task ?? ""), ...(input.mode ? ["--mode", String(input.mode)] : [])]
  return [subcommand]
}

export function registerTools(tool: Plugin.Context["tool"], cli: ProjectCli, cwd: string) {
  return tool.transform((editor) => {
    for (const name of Object.keys(TOOLS) as ToolName[])
      editor.add({
        name,
        description: TOOLS[name].description,
        input: INPUTS[name],
        execute: (input) =>
          cli.run(toolArgs(name, input as Record<string, unknown>), cwd).pipe(
            Effect.map((done) => ({ content: done.code === 0 ? done.out : `${done.out}\n(exit ${done.code})` })),
          ),
      })
  })
}
