# Fresh start on task DEM-01 - Add two numbers

Earlier attempts failed and were rolled back; the working tree is at the last green commit.
Before writing code, spend your first turns on diagnosis:
1. Read the locked tests / reference files and the failure below.
2. Write down (in your reasoning) the root cause and a short plan.
3. Then implement the plan with small, verified steps - compile after each file.

## What went wrong before
```
Gate `tests` failed: 1 test failed
```
attempt 1 (implement): tests - 1 failed

## Notes left by the previous attempt
(none)

## Goal
Provide add(a, b) in calc.py.

## Acceptance criteria
1. add(1
2. 2) returns 3
3. negative numbers work

## Allowed paths
- calc.py
- tests/**

## Locked paths
- tests/test_locked.py
- the harness workspace: the numbered stage folders and `.harness/`
- every test file that already exists and that this task did not write: put new tests in a new test file

## Read these first
- README.md

## Spec excerpt
<!-- 02_specs/output/calc.md#add -->
## Add {#add}
add returns the sum.

## Where files go (the fixed structure of the project; a file anywhere else is rejected)
(this project defines no fixed structure; follow the allowed paths)

## Rules for this kind of work
### tests
1. One behaviour per test method, named `test_<condition>_<expected>`.
2. Tests use `unittest` only and need no network, clock or random source; pass those in as arguments or fakes.
3. Assert on results, not on implementation details; a test that cannot fail is not a test.

## Decisions that apply (accepted architecture decisions; follow them)
(none)

## Existing files in scope
tests/__init__.py

## Verify before finishing
- `python3 -m unittest`

Reply with the single TASK_DONE line when the verify commands pass.
