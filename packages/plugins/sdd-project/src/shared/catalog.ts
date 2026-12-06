// What the plugin offers, by audience (sdd-harness/BACKLOG.md, rule 6): the commands are for people, the tools for the
// model. Every action that approves, signs off, starts, stops or unblocks is a command only; the model's tools read.

/** The slash commands, each a person's action. */
export const COMMANDS = {
  "project-init":
    "Start a project: project-init <stack> <name> [--package <package>] [--model <provider>/<model>] (default: the model OpenCode is configured with)",
  "project-adopt": "Bring an existing project in: project-adopt <stack> <name> [--package <package>] [--model <provider>/<model>]",
  "project-plan": "Plan from the submitted requirements: project-plan [requirements|specs|backlog] (all stages when none)",
  "project-run": "Build the backlog in the background: project-run [--once] [--task <ID>] [--max-tasks <N>] [--dry-run]",
  "project-stop": "Stop the background build or planning; the task it was on resumes on the next run",
  "project-unblock": "Let a blocked task run again: project-unblock <task ID>",
  "project-approve":
    "Approve with your name: project-approve [<file> ...] --by <your name> | project-approve rules --by <your name> | project-approve (lists the documents)",
  "project-signoff": "Sign off a finished phase with your name: project-signoff <phase> --by <your name> (status when no phase)",
  "project-doctor": "Check the setup: the project tool, the stacks, the environment, the rules and the backlog",
  "project-ui": "Start the project dashboard and get its address: project-ui [--read-only] | project-ui stop",
} as const

export type CommandName = keyof typeof COMMANDS

/** The model's tools, each with the one read-only `sdd-harness` subcommand it runs. */
export const TOOLS = {
  project_status: {
    description: "Where the project's build stands: tasks by state and what comes next.",
    subcommand: "status",
  },
  project_validate: {
    description: "Checks the project before a build: backlog, specifications, contracts, rules and structure.",
    subcommand: "validate",
  },
  project_plan: { description: "The backlog in the order it will be built.", subcommand: "plan" },
  project_prompt: { description: "The exact instructions a task's next attempt will get (its contract).", subcommand: "prompt" },
} as const

export type ToolName = keyof typeof TOOLS

/** `sdd-harness` subcommands that change nothing. */
export const READ_ONLY = ["version", "profiles", "config", "validate", "preflight", "plan", "status", "prompt", "documents"] as const

/**
 * `sdd-harness` subcommands that are a person's action: they approve, sign off, start or change the build, or change
 * the project. None may be run by a tool.
 */
export const PERSON_ONLY = ["init", "adopt", "assess", "identity", "unblock", "rules", "approve", "signoff", "stage", "stages", "run"] as const
