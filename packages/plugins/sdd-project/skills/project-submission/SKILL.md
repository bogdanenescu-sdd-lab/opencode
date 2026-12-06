---
name: project-submission
description: Write a requirement submission for a project built by the project tool (sdd-harness), in the exact form its planning stages read. Use when someone describes what an application must do, or a constraint it must meet, and it should become input for /project-plan.
---

# Writing a requirement submission

A submission is what an owner asks for, in their words. The planning stage turns submissions into numbered
requirements (`/project-plan requirements`); it does not invent any. One submission, one concern.

## Where

- What users and the organisation need: `01_requirements/input/business/<stamp>-<slug>.md`
- Constraints and qualities (integration, performance, security, operations, data): `01_requirements/input/technical/<stamp>-<slug>.md`

`<stamp>` is the local time as `YYYYMMDD-HHMMSS`, `<slug>` the title in lower case with `-` between words (at most 48
characters). Never overwrite another file: add `-2` when the name is taken.

## Form

```markdown
---
kind: business
title: Employees request leave
author: Ana Pop
submitted: 2026-12-06T14:05:00
---

# Employees request leave

An employee asks for days off: the first and last day, and the kind of leave. Their manager sees the request and
approves or refuses it with a reason. The employee sees the decision.
```

- `kind`: `business` or `technical`, the same as the folder.
- `author`: the name of the person who asks for it. Ask them; never take it from anywhere else.
- `submitted`: the local date and time.
- The body says what is needed and why, with examples, numbers and limits where they exist. It does not design the
  solution, name classes or tables, or choose a technology outside the project's stack.

## Good submissions

- Testable: someone can say whether it is met.
- One concern: split "employees request leave and see their balance" in two.
- Complete: who, what, when, what happens when it goes wrong.
- Technical submissions have a measure: "a request is answered within 300 ms for 95% of calls", not "fast".

Changing a submission later is fine; it is planned again on the next `/project-plan`. Removing one withdraws the
requirement made from it.
