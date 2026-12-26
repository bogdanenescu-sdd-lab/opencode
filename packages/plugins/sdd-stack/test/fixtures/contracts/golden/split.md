# Split task DEM-01 - Add two numbers

This task failed repeatedly. Do NOT write code. Propose 2-4 smaller sequential subtasks and
write them as YAML to the single allowed path below. The harness validates the proposal
mechanically and rejects it if any rule is broken.

## Last failure
```
Gate `tests` failed: 1 test failed
```

## Original goal
Provide add(a, b) in calc.py.

## Original acceptance criteria (numbered - every number must be covered)
1. add(1
2. 2) returns 3
3. negative numbers work

## Allowed path
- calc.py
- tests/**

## Spec excerpt
<!-- 02_specs/output/calc.md#add -->
## Add {#add}
add returns the sum.

## Required YAML format
```yaml
tasks:
  - id: DEM-01.1
    title: short imperative title
    goal: |
      what this subtask achieves
    acceptance:
      - criterion
    covers: [1, 2]            # numbers of original acceptance criteria this subtask satisfies
    paths:                    # each entry must be one of the original allowed paths, or a
      - path/to/file          # concrete file path that those patterns already match
    tests: "test_<module>.py"
    min_tests: 2              # optional: how many of the original task's required tests this subtask adds
  - id: DEM-01.2
    ...
```
Rules: ids are `DEM-01.1`, `DEM-01.2`, ... in order; each subtask depends on the
previous one; the union of `covers` must include every original criterion. A split never lowers the number of tests the
original task requires: without `min_tests` each subtask adds an even part of it, and stated numbers must add up
to at least that number. Tests of earlier subtasks stay and count for later ones that run the same selector.

Reply with `TASK_DONE DEM-01: split proposal written`.
