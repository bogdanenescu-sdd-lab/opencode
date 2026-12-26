# @sdd/stack

The engine of the project tool, `sdd-stack`: it plans a backlog of small tasks from requirements, builds it with a
model, and accepts a task only when deterministic gates pass. It is the TypeScript port of gen-harness 1.14.2; the plan
is in [sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md), and every deliberate difference from gen-harness is listed
in [sdd-stack/differences.md](../../../sdd-stack/differences.md). How to install and use it:
[sdd-stack/README.md](../../../sdd-stack/README.md).

It doesn't depend on OpenCode's code; the `@sdd/project` plugin drives it from OpenCode as a separate process. The
model always runs through OpenCode (`opencode run`), one separate process per attempt, as the `harness-worker` agent
the engine defines for that run: it may write only in its checkout and run only the shell commands the stack allows
(`adapters.opencode.shell`).

## Command line

Every command takes `--project DIR` (default: the current folder) and `--config FILE` (another project file).

```sh
# about the tool and the project
sdd-stack version                    # the engine's version and commit
sdd-stack profiles                   # the installed stacks (sdd-stack-* packages next to this one)
sdd-stack config [--json]            # the effective configuration of the project

# a project
sdd-stack init --profile P --name N [--package PKG] [--model M] [--force]   # scaffold a new project
sdd-stack adopt TARGET --profile P --name N [--package PKG] [--model M] [--init-git] [--allow-dirty]
                                     # an existing project: scaffold, assess, file the roadmap as submissions; one commit
sdd-stack assess                     # measure the project against the rules again (00_adoption/output/ASSESSMENT.md)

# checks and views (they change nothing)
sdd-stack validate                   # backlog, specifications and decision records, contracts, rules, structure
sdd-stack preflight                  # the environment: git, OpenCode and the model, the stack's own checks
sdd-stack plan                       # the backlog in build order
sdd-stack status [--cost | --json]   # where the run stands; --cost the spending, --json feeds the panel in OpenCode
sdd-stack prompt ID [--mode MODE]    # the contract a task's next attempt gets (implement, fix, diagnose, split, test-first)
sdd-stack documents                  # the requirement, specification and decision documents, approved or draft

# a person's actions
sdd-stack approve [FILE ...] --by NAME   # approve documents (every draft one when none is named)
sdd-stack rules [status | approve --by NAME]   # rules change only with a person's approval
sdd-stack signoff [PHASE --by NAME]  # sign off a finished phase (review.phase_signoff); its status without a phase
sdd-stack unblock ID                 # a blocked task goes back to PENDING
sdd-stack identity [--write]         # the standing instructions rendered from the rules; --write writes AGENTS.md

# planning and building
sdd-stack stage NAME [--model M] [--dry-run]    # one planning stage: requirements, specs or backlog
sdd-stack stages [--first NAME] [--model M] [--dry-run]   # the stages in order, stopping at the first not accepted
sdd-stack run [--once] [--task ID] [--max-tasks N] [--forever] [--dry-run] [--skip-preflight]

# the dashboard
sdd-stack ui [--port 8787] [--no-open] [--read-only] [--dry-run] [--host H] [--allow-remote-actions]
             [--host-name NAME ...] [--tls-cert FILE --tls-key FILE]
sdd-stack users list | add NAME [--role submitter|approver] [--password-stdin] | remove NAME
```

`run --forever` keeps looking for unblocked work (`poll_seconds`); `--dry-run` uses the fake model, which applies
patches from `.harness/fixtures`. At a terminal, a run whose rules changed asks for approval; elsewhere it stops.

Exit codes: 0 done, 1 a problem, 2 nothing runnable or bad input, 3 not ready (preflight, not a git repository), 4
run budget reached, 5 another run holds the project, 6 the rules changed and wait for a person's approval.

## How a task is built

- **Isolation:** each attempt works in its own git worktree (`isolation.mode: worktree`, or `in-place`); ignored
  files are dropped before the gates, and a tripwire stops a task whose attempt changed the main checkout, `.git` or
  the state. Commands run with a filtered environment (`sandbox.env_allow`) and optionally in a sandbox
  (`sandbox.preset: auto | seatbelt | bwrap`, or your own `sandbox.command`), for the gates and optionally the model,
  hiding credentials (`sandbox.read_deny`) and optionally the network.
- **Ladder:** a task that fails goes up its ladder: `default` is implement, fix, fix, diagnose (fresh start), fix,
  split; `test-first` and `doc` have shorter ones. A provider failure (login, usage limit, endpoint, overflow) charges
  no attempt; it waits and retries. An environment failure (`gates.env_markers`) waits too, then blocks the task with
  reason "environment".
- **Gates:** each task kind has its gate list (`backlog_rules.gate_profiles`, `kind_defaults`, `required_gates`).
  Built in, needing no stack knowledge: `scope`, `locked`, `nostub`, `size`, `headings`, `hastests`, `layout`;
  `tests` and `red` (a test-first task's tests must fail) use the stack's test command and report reader (JUnit XML,
  `.trx`, output patterns). Every other gate is a shell command in `gates.commands` or a plugin. The planning stages
  have their own: `stage-format`, `stage-chain`, `stage-backlog`.
- **Bundled gates** (`gates.plugins: ["catalog:<file>"]`): `secrets`, `pinned` (exact versions in Python, npm, Maven,
  Gradle, Docker and NuGet manifests), `stack` (one coherent Maven stack), `uistack` (one coherent npm lock),
  `dotnet` (central package management, one target framework), `migrations` (naming, order, never edited),
  `coverage` (changed lines covered, from lcov, JaCoCo or Cobertura), `bpmn`, `realm` (Keycloak realm safety),
  `cipipeline` (GitLab CI), `slices` (Python slice imports), and the opt-in `licence` (headers) and `traceability`
  (requirement ids in tests).
- **Protection:** a task writes only its paths and its kind's places; tests that existed when it started, the
  planning folders, `.harness/` and `.git/` are out of reach (`governance.reserved`, `backlog_rules.protect_tests`);
  placeholders and switched-off tests are refused (`gates.forbidden_patterns`).
- **Record:** a green task is one commit, with an evidence record in `05_verify/output`; every event goes into a
  hash-chained ledger (`.harness/state/ledger.jsonl`), with the engine's identity and the toolchain versions.
- **Limits:** spending per attempt, task and run in USD or tokens (`budget`); a task over its limit is blocked, a run
  over its limit stops before the next task.

## Around the build

- **Planning:** `stage`/`stages` take the submissions in `01_requirements/input/` and write requirements, specifications
  with decision records (`02_specs/output/adr`) and the backlog, each committed as a draft. `planning.model` may name a
  different model for planning. While a run works, newly submitted requirements are taken in from the inbox branch
  after the current task and the stages run again (`planning.auto_update`).
- **Approval:** documents are approved with `approve` (or the dashboard); with `trace.require_approved`, a task whose
  specification is not approved does not run. Rules (`_reference/**`, `.harness/project.yaml`, `.harness/contracts/**`)
  are fingerprinted in `.harness/rules.lock` with the approver's name; a change waits for `rules approve`. With
  `review.phase_signoff`, a phase starts only after a person signed off the earlier ones.
- **Roles:** a task kind may have its own role, rule topics and model (`roles`; `pipeline` is the DevOps engineer).
- **CI:** with `ci.enabled`, a green commit is pushed and its pipeline awaited (`ci.backend: gitlab | github`), with
  `ci.fix_rounds` attempts to fix a red pipeline.
- **Team work:** with `git.remote`, colleagues push requirement, document and approval changes to its inbox branch, and
  the run applies them before each task; `git.push_after_task` pushes the work as it grows. Rule approvals are never
  taken from the remote.
- **Notifications:** `notify_command` runs on run events, with `HARNESS_EVENT` and `HARNESS_MESSAGE` set.

## Dashboard

`sdd-stack ui` serves the project's dashboard (`src/dashboard`) and prints its address. Its tabs: Plan (submit and
withdraw requirements, run the planning stages, read, edit and approve their documents, approve changed rules, sign off
phases, start and stop the build), Backlog, Dependency graph, Activity (the ledger) and Tokens and cost; each task
opens with its attempts, gate reports and transcripts. `--read-only` turns the actions off. While a run or a job is
active, document changes go to the inbox branch and no second job starts.

With no accounts, names are typed. As soon as `sdd-stack users add` creates one (in `.harness/state/users.json`, out
of reach of every task), the dashboard asks for a login and records the logged-in name: a `submitter` may submit and
withdraw their own requirements; an `approver` may also approve, edit, sign off and start or stop jobs. Five wrong
passwords lock a name for a minute.

It answers only on this machine unless `--host` says otherwise; then actions are off unless `--allow-remote-actions` is
given, it answers only to this machine's addresses and the names given with `--host-name`, and with accounts it should
be served over HTTPS (`--tls-cert`, `--tls-key`).

## Configuration

Engine defaults ([defaults/engine.yaml](defaults/engine.yaml), which is also the schema: an unknown key is refused),
then the stack profile, then the project's `.harness/project.yaml`. Mappings merge, other values replace, and a key
ending in `+` appends to a list. A project may override any contract template in `.harness/contracts/`. A profile is a
path relative to the project, or the name of an installed stack: `generic`
([sdd-stack-generic](../sdd-stack-generic/README.md), which also explains how to add a stack), `python-unittest`
([sdd-stack-python-unittest](../sdd-stack-python-unittest/README.md)), `web-base`, the shared base of the web stacks
([sdd-stack-web-base](../sdd-stack-web-base/README.md)), `quarkus-quinoa`
([sdd-stack-quarkus-quinoa](../sdd-stack-quarkus-quinoa/README.md)), `spring`
([sdd-stack-spring](../sdd-stack-spring/README.md)), `dotnet` ([sdd-stack-dotnet](../sdd-stack-dotnet/README.md)), or
`node` ([sdd-stack-node](../sdd-stack-node/README.md)).

The model is `model.name` (`<provider>/<model>`, any model `opencode models` lists); `HARNESS_MODEL` overrides it for
one run, and a ladder step, a task kind or a role may name another.

## Tests

`bun test`. The configuration fixtures in `test/fixtures/config` were recorded from gen-harness 1.14.2 with
`script/record-config-baseline.py`; the port must produce exactly the same configuration and refuse the broken
fixtures with the same message. Behaviour against gen-harness end to end is checked by
[sdd-eval](../sdd-eval/README.md).

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
