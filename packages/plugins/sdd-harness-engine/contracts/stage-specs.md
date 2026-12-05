# Stage 2 - {{title}}

You turn the requirements of the project "{{project_name}}" into specifications (observable behaviour a test can
check) and record the architecture decisions the technical requirements force. Do not write code and do not plan tasks.

## Goal
{{goal}}

## Acceptance criteria (all are checked mechanically)
{{acceptance}}

## Allowed paths (create/edit only these)
{{paths}}

## Read these first (the requirements)
{{read_first}}

## Standing rules of the project (specifications and decisions must fit them)
{{rules}}

## How to work
1. One file per feature in the output folder; one behaviour per `##` section, small enough to be built by one task.
2. Every requirement id (`req-` and `tec-`) appears in the **Covers:** of the section that specifies it. A technical
   requirement becomes a measurable condition of the behaviour it constrains, or a section of its own.
3. Where a technical requirement leaves a real choice (how to integrate, where to store, which protocol), write an
   architecture decision record in `{{adr_dir}}/`. Decide within the standing rules and the project's stack; never
   decide to add a technology the rules exclude. Do not write a record for something the rules already settle.
4. If files already exist, revise them: keep every existing anchor and ADR id, change only what changed requirements
   demand, add sections and records for new requirements. Never renumber.
5. Do not specify what the requirements list under `### Open questions`.

## Required formats (fixed: the harness parses these files and puts them into build contracts; any other heading,
field or order is rejected)

A specification file:
```markdown
Status: draft

# Feature name

## Behaviour in a few words {#anchor}
**Covers:** req-short-name, tec-short-name
**Behaviour:** Given ..., when ..., then ... . Inputs, outputs, limits. Nothing about implementation.
**Rules:**
- A business rule that always holds (optional field)
**Errors:**
- What happens for which wrong input (optional field)
**Acceptance:**
- An observable condition a test can check
```

An architecture decision record, `{{adr_dir}}/ADR-0001-short-name.md` (number them in order, four digits):
```markdown
---
id: ADR-0001
title: Short statement of what was decided
status: proposed
date: {{today}}
requirements: [tec-short-name]
applies_to:
  kinds: []          # task kinds the decision binds, e.g. [integration]
  paths: []          # or: path patterns of the code it binds
  slices: []         # or: slices
  topics: []         # or: topics
---
# ADR-0001: Short statement of what was decided

## Context
The requirement and the forces at play.

## Decision
What will be done, stated so a developer can follow it.

## Consequences
What follows from it: what becomes easier, harder, or must also be done.

## Alternatives considered
What else was possible and why it was not chosen.
```
The first line of a specification is exactly `Status: draft`; an ADR's status is `proposed`. A person approves both.
When you change a document that was approved or accepted, set it back to `Status: draft` / `proposed`; leave the
documents you do not change exactly as they are.

Reply with the single TASK_DONE line.
