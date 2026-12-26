# Test-first task DEM-01 - Add two numbers

Requirements: REQ-7

You write the executable specification. A later task implements it, and it will NOT be allowed
to change your tests. So the tests must encode exactly the acceptance criteria below - no more,
no less - with clear names (`givenX_whenY_thenZ`) and one behaviour per test.

## Behaviour to specify
Provide add(a, b) in calc.py.

## Acceptance criteria -> at least one test each
1. add(1
2. 2) returns 3
3. negative numbers work

## Allowed paths
- calc.py
- tests/**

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

## Rules for this task
- Production code: create only the types/functions the tests need, with bodies that return a trivial wrong value.
  Do NOT implement behaviour. Do NOT throw 'not implemented' errors.
- Tests must compile/load and must FAIL for behavioural reasons (assertions), not for syntax or import errors.

## Verify before finishing (the test command is expected to FAIL)
- `python3 -m unittest`

Reply with the single TASK_DONE line when tests compile and fail on assertions.
