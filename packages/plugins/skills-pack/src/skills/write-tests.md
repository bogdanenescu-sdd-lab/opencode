# Write Tests

Add tests that would catch a real regression in the code the user names, following the project's own test conventions.

## Learn the conventions first

- Find the test runner and how tests are run (`package.json` scripts, `Makefile`, `pyproject.toml`, CI workflow files).
- Read two or three existing tests near the code under test and copy their structure, helpers, fixtures and naming.
- Read any testing guidance in `AGENTS.md`, `CLAUDE.md` or `CONTRIBUTING.md`; it wins over this skill.

## Decide what to test

- If the user named a function, file or change, test that. Otherwise ask what to cover.
- List the behaviours that matter: the main path, boundaries (empty, one, many, limits), invalid input and errors, and any bug that was just fixed.
- Prefer testing through the public interface over private helpers.

## Write them

- One behaviour per test, named after the behaviour ("rejects an expired token"), not the function.
- Use real implementations where practical. Mock only what is slow, non-deterministic or external (network, clock, randomness), and prefer the project's existing fakes.
- Do not copy the implementation's logic into the test to compute the expected value; use literal expected values.
- Control time and randomness instead of sleeping or retrying.
- Keep tests independent: no shared mutable state, no order dependence, clean up temporary files.

## Check they can fail

Run the new tests and make sure they pass. Then break the code under test on purpose (flip a condition, return early) and confirm at least one test fails; restore the code afterwards. A test that cannot fail is removed or rewritten.

## Report

List the tests added with what each covers, the command to run them, and any behaviour you chose not to cover and why.
