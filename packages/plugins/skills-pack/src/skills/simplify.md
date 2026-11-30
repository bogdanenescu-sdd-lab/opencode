# Simplify

Make recently changed code simpler without changing what it does.

## Scope

- If the user named files or a commit, work on those. Otherwise work on uncommitted changes (`git diff HEAD`).
- Only touch code in scope. Do not reformat or refactor unrelated code.

## Look for

- Code that duplicates something the project already has: search for an existing helper before keeping a new one.
- Helpers used once that make the reader jump around without naming a real concept; inline them.
- Variables assigned once and used once right away; inline them when the expression stays readable.
- Nested conditionals that early returns would flatten; `else` after `return`.
- Defensive checks for states the types or an earlier check already rule out.
- Loops that are a plain `map`, `filter` or `find`.
- Comments that repeat the code. Keep comments that explain why.
- Dead code: unused parameters, exports, branches, feature flags that are always on.
- Over-general code: options, parameters or abstractions with only one caller and no second one in sight.

Follow the project's style rules in `AGENTS.md` or `CLAUDE.md` where they differ from these.

## Keep behaviour identical

- Do not change public signatures, error messages that callers or tests match, or the order of side effects.
- Run the type checker and the tests that cover the changed code before and after. If there are no tests, say so and keep changes small and obviously equivalent.

## Report

Summarise each simplification in one line with `path:line`, and anything you chose not to change because it would alter behaviour.
