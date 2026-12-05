# Stage 3 - Backlog

**Inputs:** `../02_specs/output/`, `../_reference/rules.md`.
**Process:** `sdd-harness stage backlog` (or a person) writes `backlog.yaml`: a DAG of small tasks (each fits one context
window: one concern, one slice, a few files).
**Outputs:** `backlog.yaml` (and `overlay.yaml`, written by the harness when a task is split; do not edit by hand).
**Check:** `sdd-harness validate` - ids, kinds, gates, slices and path breadth, tests selectors, dependencies, spec
anchors, the chain requirement -> specification -> task, and that every contract renders within the token budget.
