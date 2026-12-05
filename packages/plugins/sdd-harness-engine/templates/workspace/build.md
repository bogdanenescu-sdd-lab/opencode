# Stage 4 - Build

**Inputs:** `../03_backlog/backlog.yaml`, `../_reference/` (rules by need).
**Process:** `sdd-harness run` picks the next runnable task, creates an isolated checkout, writes the task contract to
`runs/<TASK>/attempt-N-<mode>/CONTEXT.md` (+ `inputs/`), runs the model, and judges the result with the gates. A green
task becomes one commit; a failing one climbs the ladder (fix, diagnose, split) or is blocked.
**Outputs:** commits on the branch, each with its evidence file in `../05_verify/output/`; `runs/` (contracts,
transcripts, gate reports - not committed); `.harness/state/` (hash-chained ledger with a replay record and the token
use of every attempt, blocked reports).
**Hand-off:** `sdd-harness unblock <ID>` after fixing a blocked task's spec, backlog or environment.
