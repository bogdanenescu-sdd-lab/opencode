# Test-first task {{task_id}} - {{title}}

Requirements: {{reqs}}

You write the executable specification. A later task implements it, and it will NOT be allowed
to change your tests. So the tests must encode exactly the acceptance criteria below - no more,
no less - with clear names (`givenX_whenY_thenZ`) and one behaviour per test.

## Behaviour to specify
{{goal}}

## Acceptance criteria -> at least one test each
{{acceptance}}

## Allowed paths
{{paths}}

## Read these first
{{read_first}}

## Spec excerpt
{{spec}}

## Where files go (the fixed structure of the project; a file anywhere else is rejected)
{{layout}}

## Rules for this kind of work
{{task_rules}}

## Decisions that apply (accepted architecture decisions; follow them)
{{decisions}}

## Existing files in scope
{{tree}}

## Rules for this task
{{test_first_rules}}

## Verify before finishing (the test command is expected to FAIL)
{{verify}}

Reply with the single TASK_DONE line when tests compile and fail on assertions.
