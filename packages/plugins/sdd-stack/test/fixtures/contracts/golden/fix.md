# Fix task DEM-01 - Add two numbers

Your previous attempt was rejected by the harness. The working tree still contains it.
Fix the cause below; do not start over and do not touch unrelated files.

## Rejection
```
Gate `tests` failed: 1 test failed
```

## Previous attempts
attempt 1 (implement): tests - 1 failed

## Notes left by the previous attempt
(none)

## Acceptance criteria
1. add(1
2. 2) returns 3
3. negative numbers work

## Allowed paths
- calc.py
- tests/**

## Locked paths (must stay byte-identical - restore them if you changed them)
- tests/test_locked.py
- the harness workspace: the numbered stage folders and `.harness/`
- every test file that already exists and that this task did not write: put new tests in a new test file

## Rules for this kind of work
### tests
1. One behaviour per test method, named `test_<condition>_<expected>`.
2. Tests use `unittest` only and need no network, clock or random source; pass those in as arguments or fakes.
3. Assert on results, not on implementation details; a test that cannot fail is not a test.

## Decisions that apply (accepted architecture decisions; follow them)
(none)

## Spec excerpt
<!-- 02_specs/output/calc.md#add -->
## Add {#add}
add returns the sum.

## Verify before finishing
- `python3 -m unittest`

Reply with the single TASK_DONE line when the verify commands pass.
