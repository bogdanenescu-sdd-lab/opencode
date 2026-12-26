# Stage 3 - {{title}}

You plan the build of the project "{{project_name}}": a backlog of small tasks that the harness will execute one at
a time. Do not write code.

## Goal
{{goal}}

## Acceptance criteria (all are checked mechanically)
{{acceptance}}

## Allowed paths (create/edit only these)
{{paths}}

## Read these first (specifications, then decisions, then requirements)
{{read_first}}

## Rules of this project's backlog
- Task ids match `{{id_pattern}}`.
- Kinds: {{kinds}}. Gates per kind come from the profile; do not write `gates:` yourself:
{{kind_gates}}
- Extra task fields this project allows: {{extra_fields}}
- {{slice_rules}}
- No task path may reach the harness workspace: the numbered stage folders, `.harness/`, `.git/`. Never write `**`.
- Each task writes its tests in a new test file; no task can change a test file an earlier task wrote.
- A `scaffold` task sets the project up: it comes before every feature task (same or earlier phase, no dependency
  on one). Later changes to the project's set-up are feature tasks.
- A task is checked by the gates of its kind: you cannot remove one, and a `doc` or `pipeline` task cannot write
  application code. {{spec_rule}}

## Rules for this kind of work
{{task_rules}}

## Required format
```yaml
version: 1
tasks:
  - id: ABC-01
    title: One short imperative sentence
    phase: 1
    kind: implement
    deps: []
    reqs: [req-short-name]
    spec: [02_specs/output/feature.md#anchor]
    adrs: [ADR-0001]                  # only decisions that bind this task and exist; omit when none
    goal: >-
      What to build, in the words of the specification.
    acceptance:
      - Observable criterion
    paths: [the/only/files/**]        # as narrow as possible
    tests: "selector"                 # in the notation of the stack: {{test_selector_example}}
```
A task fits one context window: one concern, a few files. Order with `deps`. A behaviour is specified by a
`test-first` task and built by an `implement` task that depends on it. End each phase with a `verify` task.

If the backlog already has tasks, revise it: keep the id and the content of every task whose specification did not
change (it may already be built), add tasks for new sections, and change a task only when its section changed.

Reply with the single TASK_DONE line.
