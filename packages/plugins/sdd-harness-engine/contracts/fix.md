# Fix task {{task_id}} - {{title}}

Your previous attempt was rejected by the harness. The working tree still contains it.
Fix the cause below; do not start over and do not touch unrelated files.

## Rejection
```
{{failure}}
```

## Previous attempts
{{history}}

## Notes left by the previous attempt
{{handover}}

## Acceptance criteria
{{acceptance}}

## Allowed paths
{{paths}}

## Locked paths (must stay byte-identical - restore them if you changed them)
{{locked}}

## Rules for this kind of work
{{task_rules}}

## Decisions that apply (accepted architecture decisions; follow them)
{{decisions}}

## Spec excerpt
{{spec}}

## Verify before finishing
{{verify}}

Reply with the single TASK_DONE line when the verify commands pass.
