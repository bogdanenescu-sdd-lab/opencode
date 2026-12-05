# Fresh start on task {{task_id}} - {{title}}

Earlier attempts failed and were rolled back; the working tree is at the last green commit.
Before writing code, spend your first turns on diagnosis:
1. Read the locked tests / reference files and the failure below.
2. Write down (in your reasoning) the root cause and a short plan.
3. Then implement the plan with small, verified steps - compile after each file.

## What went wrong before
```
{{failure}}
```
{{history}}

## Notes left by the previous attempt
{{handover}}

## Goal
{{goal}}

## Acceptance criteria
{{acceptance}}

## Allowed paths
{{paths}}

## Locked paths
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

Reply with the single TASK_DONE line when the verify commands pass.
