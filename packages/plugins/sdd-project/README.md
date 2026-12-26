# @sdd/project

The project tool in OpenCode (HX-13 to HX-15 in [sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)). The project
tool, `sdd-stack`, plans and builds an application from requirements, task by task
([sdd-stack/README.md](../../../sdd-stack/README.md)). This plugin (`opencode.sdd-project`, installed as `project`
with every install of this fork) brings it into OpenCode sessions:

- slash commands for people;
- read-only tools for the model;
- the format skills;
- the project-analyst agent;
- the project panel in the terminal UI's sidebar.

Every action runs the installed `sdd-stack` command as a process of its own; the plugin never loads the engine, so a
build never runs inside the OpenCode server. It finds the command through `SDD_PROJECT_CLI`, then `PATH`, then
`~/.opencode/bin`. Install it with `install-sdd.sh --project` (`install-sdd.ps1 -Project` on Windows). Without it,
each command says how.

## A typical session

1. `/project-init <stack> <name> [--package <package>]` in an empty folder (or `/project-adopt` in an existing
   project). `/project-doctor` lists the stacks.
2. Switch to the `project-analyst` agent and describe what the application must do; it writes the submissions.
3. `/project-plan`: requirements, specifications and the backlog are planned in the background.
4. `/project-approve` lists the documents; after reviewing them, `/project-approve --by <your name>`.
5. `/project-run`: the backlog is built in the background, and the sidebar shows where it stands.
6. When something needs a person: `/project-unblock <task ID>`, `/project-approve rules --by <your name>`,
   `/project-signoff <phase> --by <your name>`; `/project-ui` for the dashboard.

## Commands (people only)

| Command | What it does |
|---|---|
| `/project-init <stack> <name> [--package <package>] [--model <provider>/<model>]` | Starts a project here (`sdd-stack init`); adds the project-analyst agent |
| `/project-adopt <stack> <name> [--package <package>] [--model <provider>/<model>]` | Brings the existing project here in (`sdd-stack adopt .`): workspace, assessment, roadmap; adds the agent |
| `/project-plan [requirements\|specs\|backlog]` | Plans from the submissions, in the background (every stage when none is named) |
| `/project-run [--once] [--task <ID>] [--max-tasks <N>] [--dry-run] [--forever] [--skip-preflight]` | Builds the backlog in the background; it goes on when the session ends |
| `/project-stop` | Stops the background build or planning, and a build started from a terminal (it holds the run lock); the task it was on resumes on the next run |
| `/project-unblock <task ID>` | Lets a blocked task run again |
| `/project-approve` | Lists the requirement, specification and decision documents, approved or draft |
| `/project-approve [<file> ...] --by <your name>` | Approves them (every draft one when none is named), as one commit with your name |
| `/project-approve rules --by <your name>` | Approves changed rules |
| `/project-signoff [<phase> --by <your name>]` | Signs off a finished phase (its status when no phase is named) |
| `/project-doctor` | The project tool's version, the stacks, the environment (preflight), the rules, the project (validate) and the build (status), in one report |
| `/project-ui [--read-only]` | Starts the project dashboard (`sdd-stack ui`) in the background on any free port, without opening a browser, and replies with its address; `--read-only` shows without actions |
| `/project-ui stop` | Ends the dashboard |

Without `--model`, a project uses the model OpenCode is configured with; any model `opencode models` lists works, and
the plugin names none of its own. An approval or a sign-off carries the name the person types after `--by`; the plugin
never takes it from anywhere else. A second `/project-run`, `/project-plan` or `/project-ui` while one runs says so
instead of starting another. Background jobs write to `04_build/runs/project-run.log`, `project-plan.log` and
`project-ui.log`; they keep running when the session ends.

## Tools (the model; each only reads)

| Tool | Runs |
|---|---|
| `project_status` | `sdd-stack status`: tasks by state and what comes next |
| `project_validate` | `sdd-stack validate`: backlog, specifications, contracts, rules, structure |
| `project_plan` | `sdd-stack plan`: the backlog in build order |
| `project_prompt` | `sdd-stack prompt <task> [--mode <mode>]`: what a task's next attempt (or the named mode: implement, fix, diagnose, split, test-first) is told |

No approval, sign-off, start, stop or unblock is among them. `test/rule6.test.ts` checks this: every tool runs a
read-only subcommand, and every person's action is reachable through a command.

## Skills and the agent

- **Skills:** `project-submission`, `project-spec` and `project-backlog` teach the model the project tool's document
  formats. They are added through the plugin's skill API, so nothing is copied; a skill of the same id that the person
  installed wins.
- **Agent:** `project-analyst` helps the owners write their requirements as submissions. OpenCode's plugin API cannot
  add an agent, so `/project-init` and `/project-adopt` write it into the project as
  `.opencode/agents/project-analyst.md`, unless that file exists.
- **What the agent may do:** read, search, ask questions, load the `project-*` skills, use `project_status`,
  `project_validate` and `project_plan`, and write only in `01_requirements/input/business/` and `technical/`.
  It asks for each submission's author instead of filling it in, and never approves, plans or builds.

## The project panel

In the terminal UI, the session's sidebar shows where the project stands. It is empty outside a project.

- **Stages:** the three planning stages, each done (✓), running with its attempt (▶), blocked (✗) or not started (·).
- **Tasks:** how many of the backlog's tasks are done, how many are in each other state (to do, running, waiting for
  CI, ...), and how many are blocked.
- **The task being worked on:** its ID and title, and the ladder step and attempt it is on (`fix, attempt 2 of 4`).
  A task left running by a run that was stopped or crashed says it resumes on the next run.
- **Next:** the task the next run starts.
- **Cost:** what was spent so far and the attempts, then the tokens (input, output, and cache writes and reads when
  there are any), the `total` row of `sdd-stack status --cost`.

The panel reads `sdd-stack status --json` through the plugin's server part, at the start and whenever the project's
configuration, state, ledger or backlog file changes (checked every second), so it follows a build started with
`/project-run` or from a terminal, and a folder that becomes a project.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
