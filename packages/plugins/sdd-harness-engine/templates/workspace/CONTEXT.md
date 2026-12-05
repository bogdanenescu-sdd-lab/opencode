# @@name@@ - workspace map (L1)

Each numbered folder is one stage; each has its own `CONTEXT.md` (inputs, process, outputs). Work flows in order; a
person reviews each stage's output and sets `Status: approved` before the next stage builds on it.

| Stage | Folder | Purpose | Run by the harness |
|---|---|---|---|
| 1 | `01_requirements/` | what the business needs, in the stakeholders' words | `sdd-harness stage requirements` (or written by people) |
| 2 | `02_specs/` | testable specifications derived from the requirements | `sdd-harness stage specs` |
| 3 | `03_backlog/` | the build plan: small tasks with paths, acceptance and tests | `sdd-harness stage backlog`; checked by `sdd-harness validate` |
| 4 | `04_build/` | the harness builds the plan task by task | `sdd-harness run` |
| 5 | `05_verify/` | phase and release checks; `05_verify/output/` holds the evidence of every accepted task | verify tasks |

Layers of context, loaded by need:
- L0 `AGENTS.md`: the identity every attempt gets (rendered from the rules; `sdd-harness identity --write`).
- L1 this map. L2 the `CONTEXT.md` of the stage being worked on.
- L3 `_reference/`: `rules.md` (always on), `rules/*.md` (topic rules, loaded only for matching tasks), stack templates.
- L4 the stage outputs (each stage's output folder, `backlog.yaml`, the code).

Rules (`_reference/`, the configuration, contract overrides) change only with a person's approval:
`sdd-harness rules approve --by NAME`, or in the dashboard. While the harness runs, change nothing on its branch: use
the dashboard or the inbox branch; it takes changes in after its current task.

Configuration: `.harness/project.yaml`. Harness state (ledger, blocked reports) lives in `.harness/state/` and is
not part of any attempt's checkout.
