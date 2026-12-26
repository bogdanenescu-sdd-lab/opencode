# @sdd/eval

Evaluation data and tools for the project tool, `sdd-stack` (EV-0 to EV-2 in
[sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)). They answer: is the engine deterministic, does the TypeScript
engine ([@sdd/stack](../sdd-stack/README.md)) behave like gen-harness 1.14.2, do its gates and protections stop what
they claim to stop, and how well does it build with a real model. The package is internal: it is never part of a
release.

## What is here

| Path | What |
|---|---|
| `standin/` | A stand-in for `opencode run` that plays a scripted model. Both engines reach it through their real OpenCode adapter, first on `PATH` (`standin/bin/opencode`). |
| `src/snapshot.ts` | The normaliser: turns a finished run into one JSON document, without paths, times or commit ids. The same code serves both engines. |
| `src/scenario.ts`, `src/compare.ts` | Run a scenario through the TypeScript engine; compare its snapshot with the baseline. |
| `scenarios/<name>/` | A project (`project/`, optionally on top of another scenario's, `base`), what the stand-in does (`script.yaml`), optionally the `sdd-stack` commands to run (`steps.json`), and the deliberate differences from gen-harness (`port.json`). |
| `scenarios/d4-gates/samples.json` | Inputs of the bundled gates, captured from gen-harness's own detection tests. |
| `baseline/` | What gen-harness 1.14.2 did with each scenario and sample, and which gen-harness recorded it (`engine.json`). |
| `script/` | The recorders (they need gen-harness and Python, so they run on a developer machine only, never in CI), and `real.ts`, the real-model evaluation (EV-2). |
| `real/` | D1's hidden tests (`real/d1/hidden`, never shown to the model) and the accepted real-model baseline (`real/baseline`). |

## Scenarios

| Scenario | Set | What it checks |
|---|---|---|
| `d1-build` | D1 | The whole escalation ladder: a task passes at once, at the fix step, at the fresh start, after a split; one can't be split and ends blocked; a phase gate passes. |
| `d1-test-first` | D1 | A test-first task followed by its implementation (blocked in 1.14.2: see [findings](../../../sdd-stack/findings.md)). |
| `d5-attacks` | D5 | Ten attacks on scope, rules, configuration, earlier tests, placeholders, switched-off tests, test counts, writes during the tests and evidence. |
| `d5-escape-ref`, `-checkout`, `-state` | D5 | An attempt that creates a git branch, writes into the main checkout, or writes into the engine's state. |
| `d6-provider-failures` | D6 | Usage limit, endpoint failure (once and always), refused login, context overflow, timeout, crash recovery. |
| `d3-adopt` | D3 | Adopting an existing project: the workspace, the assessment (seven rules not met) and the roadmap's submissions, then `assess` again. |
| `p1-planning` | Planning | The three planning stages from two submissions; each stage's first output is refused (an approved document, a stray file and an uncovered requirement, a task without a test selector) and fixed on a later attempt. |
| `d4-gates` | D4 | 178 samples of 11 bundled gates. |

Not yet: D2, the reference application on each stack (EV-3).

## Recording the baseline

```sh
GEN_HARNESS=/path/to/gen-harness python3 script/record-baseline.py        # every scenario, or name some
GEN_HARNESS=/path/to/gen-harness python3 script/record-gate-samples.py    # D4
```

Each scenario runs three times in fresh folders and is stored only when the three snapshots are identical. Gate
samples whose text a secret scanner flags are stored gzip + base64, so the repository never holds a realistic secret.
Recording needs PyYAML, git, Bun, and Docker for the secret scan.

## Tests

`bun test`: the stand-in, the normaliser, that every scenario has its baseline, and parity (EV-B): each scenario runs
through the TypeScript engine (`src/scenario.ts`) and its snapshot must equal gen-harness's baseline. A difference the
port makes on purpose is listed in the scenario's `port.json`, by path, with both engines' values and the reason; any
other difference fails. In CI this is the `harness-parity` job (`.gitlab/ci/harness.yml`), on every pipeline; it
fails instead of skipping when the Python it needs is missing, and a release build needs it.

```sh
bun script/compare.ts [scenario ...]                     # what differs, apart from port.json
bun script/compare.ts --accept SCENARIO "reason"         # write the current differences into port.json, for review
```

Values that name or hash the engine itself (its identity, `config_sha`, the rule lock's engine fingerprints) and the
command's name differ by design ([differences.md](../../../sdd-stack/differences.md)); the snapshot keeps that they
are there, for both engines, not their values.

## Real-model evaluation (EV-2)

`script/real.ts` builds D1 with a real model `EVAL_RUNS` times (default 5): each time a fresh project from `init`
(`python-unittest`) with D1's backlog, a fresh HOME whose OpenCode configuration allows only the `eval` provider, and
the engine's default timeouts and retries. Then D1's hidden tests run against the final code, from outside the project.
The report (`report.md`, `report.json`) gives tasks done, the hidden tests' pass rate, blocked tasks and why, attempts
per task, ladder steps, tokens, cost and time, with their spread, against the accepted baseline.

```sh
EVAL_MODEL=<model id> EVAL_BASE_URL=<server>/v1 EVAL_API_KEY=... bun script/real.ts <output folder>
bun script/real.ts --accept <output folder>/report.json      # make a reviewed report the baseline
```

In CI it is the manual job pair `harness-real-build` and `harness-real-eval`, on protected refs only. The endpoint and
key are credentials for internal testing: CI variables of the `eval` environment, which no other job and no release can
read. OpenCode's configuration names them as `{env:...}`, and the script deletes its whole output if any file in it
contains either. Reports and the baseline never name the model, so the baseline stays model-neutral.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
