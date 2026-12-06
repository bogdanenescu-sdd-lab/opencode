---
name: project-spec
description: The fixed form of the project tool's (sdd-harness) requirements and specifications, which its planning stages write and its checks parse. Use when reading, reviewing or editing 01_requirements/output or 02_specs/output, or explaining why a document was refused.
---

# Requirements and specifications

The planning stages write these files and a person approves them. Their form is fixed: any other heading, field or
order is refused by the checks (`sdd-harness validate`, the project_validate tool).

## Requirements: `01_requirements/output/requirements.md` and `technical.md`

```markdown
Status: draft

# Requirements

## Employees request leave {#req-request-leave}
An employee asks for days off with the first and last day and the kind of leave.
```

- The first line is exactly `Status: draft`; a person changes it to `Status: approved`.
- One requirement per `##` section, ending in `{#req-...}` (business) or `{#tec-...}` (technical). Ids never change once
  given.
- What is unclear stays out of the requirements: it goes under `### Open questions` at the end, with the submission
  it comes from.

## Specifications: `02_specs/output/<slice>.md`

The file's name is the slice the code will live in.

```markdown
Status: draft

# Leave requests

## Employee submits a request {#submit}
**Covers:** req-request-leave
**Behaviour:** Given an employee with 10 days left, when they request 3 days, then the request is saved as pending
and their manager is told.
**Rules:**
- A request never spans more days than the employee has left
**Errors:**
- A last day before the first day is refused with a message that says so
**Acceptance:**
- A pending request with the 3 days exists
```

- Fields in this order: `**Covers:**`, `**Behaviour:**`, then optional `**Rules:**` and `**Errors:**`, then
  `**Acceptance:**`. Lists are `- ` lines.
- `Covers` names requirement ids; every requirement is covered by some section.
- `Behaviour` is Given / when / then: inputs, outputs and limits, nothing about implementation.
- `Acceptance` items are observable: a test can check each.

Decisions are ADRs in the decisions folder, with `status: proposed` until a person accepts them.

## Approval

A changed document goes back to `Status: draft`. Only a person approves: `/project-approve <file> --by <their name>`.
Never set `Status: approved` yourself.
