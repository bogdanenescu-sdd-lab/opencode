---
name: project-backlog
description: The fixed form of the project tool's (sdd-harness) backlog, 03_backlog/backlog.yaml, which its planning stage writes and its builds read. Use when reading or explaining the backlog, a task's fields, or why a task was refused or blocked.
---

# The backlog: `03_backlog/backlog.yaml`

The backlog stage writes it from the approved specifications; the build runs it task by task. Each task fits one
model context: one concern, a few files.

```yaml
version: 1
tasks:
  - id: LVE-01
    title: Specify submitting a leave request
    phase: 1
    kind: test-first
    deps: []
    reqs: [req-request-leave]
    spec: [02_specs/output/leave.md#submit]
    goal: >-
      The tests for submitting a request, before the code exists.
    acceptance:
      - A pending request with the 3 days exists
    paths: [app/src/test/java/com/acme/leave/leave/**]
    tests: "com/acme/leave/leave/**/SubmitRequestTest"
  - id: LVE-02
    title: Submit a leave request
    phase: 1
    kind: implement
    deps: [LVE-01]
    reqs: [req-request-leave]
    spec: [02_specs/output/leave.md#submit]
    goal: >-
      An employee submits a request; it is saved as pending.
    acceptance:
      - A pending request with the 3 days exists
    paths: [app/src/main/java/com/acme/leave/leave/**]
    tests: "com/acme/leave/leave/**/SubmitRequestTest"
```

- `id`: a short prefix and a number, never reused.
- `kind`: `test-first` (tests that fail first), `implement`, `integration`, `ui`, `scaffold`, `pipeline`, `doc`,
  `verify` (ends a phase). A behaviour is specified by a `test-first` task and built by an `implement` task that
  depends on it.
- `spec` and `reqs` trace the task to the approved documents; `adrs` names the decisions that bind it, when any.
- `paths`: the only files the task may change, as narrow as possible; a slice's task stays in its slice.
- `tests`: the selector of the stack's test command (see the stack's rules for its form).
- `deps` orders the tasks. Changing a task that was built already is a change of its specification first.

Where the build stands: the project_status and project_plan tools. What a task's attempt is told: project_prompt.
A blocked task runs again only when a person says so: `/project-unblock <ID>`.
