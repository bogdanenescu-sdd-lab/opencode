# @sdd/project

The project tool in OpenCode (HX-13 in [sdd-harness/BACKLOG.md](../../../sdd-harness/BACKLOG.md)). The project tool,
`sdd-harness`, plans and builds an application from requirements, task by task
([sdd-harness/README.md](../../../sdd-harness/README.md)). This plugin brings it into OpenCode sessions:

- slash commands for people;
- read-only tools for the model;
- the format skills;
- the project-analyst agent.

Every action runs the installed `sdd-harness` command as a process of its own. Install it with
`install-sdd.sh --project` (`install-sdd.ps1 -Project` on Windows). Without it, each command says how.

## Commands (people only)

| Command | What it does |
|---|---|
| `/project-init <stack> <name> [--package <package>] [--model <provider>/<model>]` | Starts a project here; adds the project-analyst agent |
| `/project-adopt <stack> <name> [--package <package>] [--model <provider>/<model>]` | Brings an existing project in: workspace, assessment, roadmap; adds the agent |
| `/project-plan [requirements\|specs\|backlog]` | Plans from the submissions, in the background (every stage when none is named) |
| `/project-run [--once] [--task <ID>] [--max-tasks <N>] [--dry-run]` | Builds the backlog in the background; it goes on when the session ends |
| `/project-stop` | Stops the background build or planning; the task it was on resumes on the next run |
| `/project-unblock <task ID>` | Lets a blocked task run again |
| `/project-approve` | Lists the requirement, specification and decision documents, approved or draft |
| `/project-approve [<file> ...] --by <your name>` | Approves them (every draft one when none is named), as one commit with your name |
| `/project-approve rules --by <your name>` | Approves changed rules |
| `/project-signoff [<phase> --by <your name>]` | Signs off a finished phase (its status when no phase is named) |
| `/project-doctor` | The project tool, the stacks, the environment, the rules, the project and the build, in one report |
| `/project-ui` | Starts the project dashboard (`sdd-harness ui`) in the background and replies with its address; `--read-only` shows without actions, `/project-ui stop` ends it |

Without `--model`, a project uses the model OpenCode is configured with; any model `opencode models` lists works, and
the plugin names none of its own. An approval or a sign-off carries the name the person types after `--by`; the plugin never takes it from anywhere
else. Background jobs write to `04_build/runs/project-run.log` and `project-plan.log`.

## Tools (the model; each only reads)

| Tool | Runs |
|---|---|
| `project_status` | `sdd-harness status`: tasks by state and what comes next |
| `project_validate` | `sdd-harness validate`: backlog, specifications, contracts, rules, structure |
| `project_plan` | `sdd-harness plan`: the backlog in build order |
| `project_prompt` | `sdd-harness prompt <task>`: what a task's next attempt is told |

No approval, sign-off, start, stop or unblock is among them. `test/rule6.test.ts` checks this: every tool runs a
read-only subcommand, and every person's action is reachable through a command.

## Skills and the agent

- **Skills:** `project-submission`, `project-spec` and `project-backlog` teach the model the project tool's document
  formats. They are added through the plugin's skill API.
- **Agent:** `project-analyst` helps the owners write their requirements as submissions. OpenCode's plugin API cannot
  add an agent, so `/project-init` and `/project-adopt` write it into the project as
  `.opencode/agents/project-analyst.md`.
- **What the agent may do:** read, ask questions, use the read-only tools and the skills, and write only in
  `01_requirements/input/business/` and `technical/`.

## The project panel

In the terminal UI, the session's sidebar shows where the project stands. It is empty outside a project.

- **Stages:** the three planning stages, each done (✓), running (▶), blocked (✗) or not started (·).
- **Tasks:** how many of the backlog's tasks are done, how many are to do or running, and how many are blocked.
- **The task being worked on:** its ID and title, and the ladder step and attempt it is on (`fix, attempt 2 of 4`).
  A task left running by a run that was stopped or crashed says it resumes on the next run.
- **Next:** the task the next run starts.
- **Cost:** what was spent so far and the attempts, then the tokens (input, output and cache), the `total` row of
  `sdd-harness status --cost`.

The panel reads `sdd-harness status --json` through the plugin's server part, at the start and whenever the project's
state, ledger or backlog file changes (checked every second), so it follows a build started with `/project-run`.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
