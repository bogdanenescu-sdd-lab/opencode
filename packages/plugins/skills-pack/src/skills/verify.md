# Verify

Check that a change actually works before calling it done, and report the results honestly.

## Work out what "works" means

- Restate what the change is supposed to do, from the user's request, the plan or the commit message.
- List how to observe it: a test, a command, an HTTP request, output in the terminal, a page in the browser.

## Run the project's checks

- Find the commands in `package.json` scripts, the `Makefile`, CI workflow files or `AGENTS.md`/`CLAUDE.md`, and run the relevant ones: build, type check, lint, the tests that cover the change.
- Run them from the directory the project expects. Read failures fully before deciding they are unrelated; if one is unrelated, show why (it fails the same way without the change).

## Exercise the change itself

- Run the code path the change affects, with realistic input, and look at the result. Passing type checks and unit tests is not the same as the feature working.
- Try at least one edge case and one failure case.
- For a bug fix, confirm the original reproduction no longer fails.

## Report

- What you ran, and the result of each, with the relevant output.
- What you could not check and why (no test environment, needs credentials, needs a human).
- A one-line conclusion: verified, verified with caveats, or not working.

Never describe something as working if you did not see it work.
