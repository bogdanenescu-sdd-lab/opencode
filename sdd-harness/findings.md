# What the evaluation found in gen-harness 1.14.2

Found while recording the EV-0 baseline. Each is recorded as gen-harness behaves, so the baseline stays a faithful
reference; where the port behaves differently on purpose, the difference goes into [differences.md](differences.md)
with the backlog item that makes it.

| # | Finding | Evidence | Port |
|---|---|---|---|
| 1 | A test-first task followed by its implementation can't pass. The implementing task must change a test file (`hastests`), but the tests it would change are locked because the test-first task wrote them. Both bundled code profiles require `hastests`. | scenario `d1-test-first`: CAL-02 blocked after 5 attempts | HX-5 decides: `hastests` passes when a test-first dependency supplies the tests |
| 2 | The containment check doesn't see new files, or changes to files other than `state.json`, the ledger's line count and `users.json`, in the harness state folder. The documentation says an attempt that changes the harness state is stopped. | scenario `d5-escape-state`: `planted.json` is written and the task ends DONE | HX-7: compare the whole state folder, except what the harness itself writes |
| 3 | A task resumed after a crash continues from its old checkpoint. If anything was committed in between (a task a person unblocked, say), it can't be integrated: `git merge --ff-only` fails and the task is blocked. | first D6 recording, when the interrupted task ran last | HX-9: resume from the current head |
| 4 | Suspected: a gate can judge stale code when an attempt rewrites a Python file within the same second and at the same size, because Python's bytecode cache checks only the size and the second. A D1 recording passed or failed CAL-04 by chance until consecutive attempts differed in length. `clean_ignored` should remove `__pycache__` before the gates, which suggests it doesn't in this case. | first D1 recordings: CAL-04 DONE at attempt 4, BLOCKED, or DONE at attempt 5 | HX-5: confirm, then clean ignored files before every gate run |
| 5 | Acceptance criteria written as a YAML flow list split at commas inside them: `[add(1, 2) returns 3]` becomes two criteria. gen-harness's own golden contract shows it (`add(1`, `2) returns 3`). | `tests/golden/implement.md`; first D1 split proposal rejected for "items not covered: [3, 4]" | HX-3: warn when an acceptance item has unbalanced brackets |
| 6 | Its OpenCode adapter passes `--dir`, which `opencode run` doesn't have. | spike finding 1 | HX-8 |
| 7 | A runner that is refused the run lock empties `run.lock` anyway: it opens the file for writing before trying the lock. The running process's id is gone, so the dashboard and `runner_pid()` report that nobody is running. | `state.py` `acquire_run_lock`; found while porting it (HX-3) | HX-3: open without emptying, write the id once the lock is held |
| 8 | When a section has more than one malformed list field (Acceptance, Rules, Errors), the problems come in Python's set order, which depends on string hashing and changes between runs. | `docformat.py` `_check_fields` (`LISTS & set(found)`); found while porting it (HX-4) | HX-4: a fixed order |
