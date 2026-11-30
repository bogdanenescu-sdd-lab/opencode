# Debug Issue

Find the root cause of a bug and fix it, with evidence at each step. Guessing and patching symptoms is the failure mode to avoid.

## 1. Pin down the symptom

- Get the exact error, stack trace, log lines or wrong output, and the steps or input that trigger it. Ask the user for anything missing that you cannot find yourself.
- Note what is expected instead, and whether it ever worked (if so, `git log` and `git bisect` can find the change that broke it).

## 2. Reproduce it

- Reproduce the failure with the smallest command you can: a single test, a script, a request. Write a failing test when the project has a test suite; it becomes the regression test.
- If you cannot reproduce it, say so and gather more evidence (logs, versions, configuration, data) before changing code.

## 3. Find the cause

- Read the code on the failing path, starting from where the symptom appears and walking back to where the bad value or state was produced.
- Form one hypothesis at a time and test it with a probe: a log line, an assertion, a debugger breakpoint or a smaller reproduction. Remove probes afterwards.
- Check the obvious first: inputs, configuration, environment, versions, stale caches or build output.
- Stop when you can explain the whole chain from cause to symptom. If part of it is still a guess, keep going.

## 4. Fix the cause

- Change the code where the bad state originates, not where it is noticed.
- Look for the same mistake elsewhere: other callers, sibling functions, copies of the pattern.
- Keep the fix minimal; separate any cleanup.

## 5. Prove it

- Run the reproduction and the new test: they pass now and failed before.
- Run the surrounding tests and the type checker.

## Report

State the root cause in one or two sentences, the fix with `path:line`, how you verified it, and any related risks you noticed but did not change.
