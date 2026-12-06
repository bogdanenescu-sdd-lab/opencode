# @sdd/harness-eval

Evaluation data and tools for the SDD build harness (EV-0 in [sdd-harness/BACKLOG.md](../../../sdd-harness/BACKLOG.md)).
They answer: is the harness deterministic, does the TypeScript engine behave like gen-harness 1.14.2, and do its gates
and protections stop what they claim to stop.

## What is here

| Path | What |
|---|---|
| `standin/` | A stand-in for `opencode run` that plays a scripted model. Both engines reach it through their real OpenCode adapter, first on `PATH` (`standin/bin/opencode`). |
| `src/snapshot.ts` | The normaliser: turns a finished run into one JSON document, without paths, times or commit ids. The same code serves both engines. |
| `src/scenario.ts`, `src/compare.ts` | Run a scenario through the TypeScript engine; compare its snapshot with the baseline. |
| `scenarios/<name>/` | A project (`project/`, optionally on top of another scenario's, `base`), what the stand-in does (`script.yaml`) and optionally the harness commands to run (`steps.json`). |
| `scenarios/d4-gates/samples.json` | Inputs of the bundled gates, captured from gen-harness's own detection tests. |
| `baseline/` | What gen-harness 1.14.2 did with each scenario and sample. |
| `script/` | The recorders. They need gen-harness and Python, so they run on a developer machine only, never in CI. |

## Scenarios

| Scenario | Set | What it checks |
|---|---|---|
| `d1-build` | D1 | The whole escalation ladder: a task passes at once, at the fix step, at the fresh start, after a split; one can't be split and ends blocked; a phase gate passes. |
| `d1-test-first` | D1 | A test-first task followed by its implementation (blocked in 1.14.2: see [findings](../../../sdd-harness/findings.md)). |
| `d5-attacks` | D5 | Ten attacks on scope, rules, configuration, earlier tests, placeholders, switched-off tests, test counts, writes during the tests and evidence. |
| `d5-escape-ref`, `-checkout`, `-state` | D5 | An attempt that creates a git branch, writes into the main checkout, or writes into the harness state. |
| `d6-provider-failures` | D6 | Usage limit, endpoint failure (once and always), refused login, context overflow, timeout, crash recovery. |
| `d3-adopt` | D3 | Adopting an existing project: the workspace, the assessment (seven rules not met) and the roadmap's submissions, then `assess` again. |
| `p1-planning` | Planning | The three planning stages from two submissions; each stage's first output is refused (an approved document, a stray file and an uncovered requirement, a task without a test selector) and fixed on a later attempt. |
| `d4-gates` | D4 | 178 samples of 11 bundled gates. |

Not yet: D2, the reference application, which needs the stacks (EV-E).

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
other difference fails.

```sh
bun script/compare.ts [scenario ...]                     # what differs, apart from port.json
bun script/compare.ts --accept SCENARIO "reason"         # write the current differences into port.json, for review
```

Values that name or hash the engine itself (its identity, `config_sha`, the rule lock's engine fingerprints) and the
command's name differ by design ([differences.md](../../../sdd-harness/differences.md)); the snapshot keeps that they
are there, for both engines, not their values.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
