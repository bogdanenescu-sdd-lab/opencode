# Security Review

Look for vulnerabilities an attacker could actually exploit in this code. Report them with evidence; do not edit code unless asked.

## Scope

- If the user named files, a commit, a branch or a pull request, review that. Otherwise review uncommitted changes (`git diff HEAD` plus untracked files).
- A review of a change still needs the surrounding code: follow data from where it enters to where it is used.

## Map the attack surface first

1. List the entry points the change touches: HTTP handlers, CLI arguments, environment variables, files read, messages from queues or other processes, data from a model or a third-party API.
2. For each, note who controls the input and what privileges the code runs with.

## Check, in this order

1. **Injection**: input reaching a shell command, SQL, a file path (`../`), a regular expression, HTML or a template, `eval`, deserialisation, or a URL the server then fetches (SSRF).
2. **Authentication and authorisation**: endpoints or actions without a check, checks done on the client only, IDs a user can change to reach another user's data.
3. **Secrets**: keys, tokens or passwords in code, config, logs, error messages or test fixtures; secrets sent to third parties.
4. **Cryptography**: home-made crypto, weak or missing randomness for tokens, comparing secrets with `==` instead of a constant-time check, disabled TLS verification.
5. **Resource exhaustion**: unbounded input sizes, regular expressions that backtrack, loops or recursion driven by input.
6. **Dependencies**: newly added packages, unpinned versions, install scripts.
7. **Unsafe defaults**: debug modes, permissive CORS, world-readable files, features on by default that expose data.

## Evidence

For every finding, trace the path from the attacker-controlled source to the dangerous sink and show it with `path:line` references. Rate it:

- **High**: exploitable now with realistic access.
- **Medium**: exploitable with an additional condition you can name.
- **Low**: defence in depth.

Drop anything you cannot trace. Do not report theoretical issues in code an attacker cannot reach.

## Report

Findings ordered by rating, each with the path from source to sink, the impact, and a specific fix. Finish with what you checked and found clean, so the reader knows the review's coverage.
