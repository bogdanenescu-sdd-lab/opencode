# Refactor

Restructure code without changing its behaviour, in small steps that each keep the build and tests green.

## Before starting

- Confirm the goal with the user if it is vague: what should be easier afterwards (adding a feature, testing, reading)?
- Find the tests that cover the code. If coverage is thin, add characterisation tests first that pin down current behaviour, including its quirks.
- Run the type checker and those tests to get a clean baseline.

## Plan the steps

Break the refactor into steps that each leave the code working: rename, move, extract a function, inline, introduce a parameter, split a module, replace a conditional with polymorphism or a lookup. Prefer mechanical steps and the editor's or language server's rename and move tools when available.

## Do it

- One step at a time. After each, run the type checker and the relevant tests.
- Update every caller. Search for the old name in code, tests, docs, configuration and string references.
- Keep public interfaces stable unless changing them is the point; if they change, update or deprecate deliberately.
- Do not mix behaviour changes or bug fixes into the refactor. Note them and handle them separately.

## Finish

- Run the full checks once more.
- Read the final diff as a reviewer would: is the code clearer than before? Remove leftovers such as unused exports or temporary adapters.

## Report

Summarise the structural change, the steps taken, how behaviour was kept (tests run), and any follow-ups you noticed.
