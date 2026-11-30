# Code Review

Review a change for defects a careful senior engineer would block a merge on. Report findings; do not edit code unless the user asks.

## Choose what to review

- If the user named a target, review that: a file, a commit (`git show <sha>`), a range (`git diff <a>..<b>`), a branch (`git diff <default>...<branch>`) or a pull request (`gh pr diff <number>`).
- Otherwise review the uncommitted work: `git diff HEAD` plus untracked files from `git status --porcelain`.
- Find the default branch with `git symbolic-ref refs/remotes/origin/HEAD` rather than assuming `main`.
- If there is nothing to review, say so and stop.

## Read before judging

1. Read the project's instructions (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`) for rules the change must follow.
2. Read each changed file in full, not only the diff hunks, and open the callers and callees of changed functions.
3. Work out what the change is meant to do from the commit messages, the PR description or the user. Judge it against that intent.

## What to look for, most important first

1. **Correctness**: wrong logic, off-by-one, inverted conditions, missing `await`, unhandled errors, null or undefined paths, wrong types at boundaries, broken invariants, races on shared state.
2. **Behaviour changes nobody asked for**: removed checks, changed defaults, altered public APIs, migrations that lose data.
3. **Security**: untrusted input reaching a shell, SQL, file paths, HTML or `eval`; secrets in code or logs; missing authorisation checks. Use the `security-review` skill for a deep pass.
4. **Tests**: new behaviour without a test, tests that cannot fail, tests that mock the thing under test.
5. **Project rules** from the instruction files.
6. **Maintainability**: only when it will plausibly cause a bug later (duplicated logic that must stay in sync, misleading names).

Skip style preferences a formatter or linter would settle.

## Verify every finding

For each candidate, find the concrete input or sequence of events that produces the wrong result. If you cannot describe one, drop the finding or label it a question. Prefer five real problems to twenty possible ones.

## Report

List findings most severe first. For each give:

- `path:line`
- the problem in one sentence
- the failing scenario: inputs or steps and what goes wrong
- a suggested fix, briefly

End with one line: the overall verdict (ready, ready after fixes, or needs rework). If you found nothing, say so plainly and name what you checked.
