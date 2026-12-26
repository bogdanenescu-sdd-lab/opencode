# Task {{task_id}} - {{title}}

Kind: {{kind}} | Slice: {{slice}} | Requirements: {{reqs}}

## Goal
{{goal}}

## Acceptance criteria (all must hold)
{{acceptance}}

## Allowed paths (create/edit only these)
{{paths}}

## Locked paths (must stay byte-identical)
{{locked}}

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

## Verify before finishing
{{verify}}

## How to work
1. Read the locked tests (if any) and the reference files - they define the expected API.
2. Implement the smallest change that satisfies every acceptance criterion.
3. Run the verify commands; fix until they pass.
4. Reply with the single TASK_DONE line.
