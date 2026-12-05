# Task DEM-01 - Add two numbers

Kind: implement | Slice: - | Requirements: REQ-7

## Goal
Provide add(a, b) in calc.py.

## Acceptance criteria (all must hold)
1. add(1
2. 2) returns 3
3. negative numbers work

## Allowed paths (create/edit only these)
- calc.py
- tests/**

## Locked paths (must stay byte-identical)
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

## How to work
1. Read the locked tests (if any) and the reference files - they define the expected API.
2. Implement the smallest change that satisfies every acceptance criterion.
3. Run the verify commands; fix until they pass.
4. Reply with the single TASK_DONE line.
