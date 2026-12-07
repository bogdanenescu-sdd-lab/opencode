# SDD harness: backlog

The gen-harness build engine moves into this fork as OpenCode packages. Once it matches the Python engine, the
gen-harness repository is archived.

Status: approved 2026-12-05. Work starts with HX-0.

## Decisions

| Decision | Choice |
|---|---|
| Where it lives | In this fork. Developed on the GitLab-only branch `sdd-harness`; public later. |
| Licence | MIT, the same as OpenCode. Copyright holder: Shift Digital Developers SRL. |
| Evaluation model | Whatever model the CI variable `EVAL_MODEL` names (`<provider>/<model>`, as `opencode models` lists it), with the model server's address and key in protected CI variables too. The repository names no model (HX-18). |
| Evaluation runner | Not the Strix runner. Evaluation jobs run on the normal `desktop` runner. PostgreSQL and Keycloak run as CI service containers next to the job, so the job needs no privileged Docker. |
| Workers | OpenCode only: each task attempt runs `opencode run` with this fork's binary. The Claude Code, Codex and shell adapters are not ported. |
| Dashboard | A web page served by the harness. The existing HTML, CSS and JavaScript are kept as they are. |
| Engine language | TypeScript on Bun. Python is no longer needed by the harness. Python projects are still supported as a stack. |

## Rules for every item

1. **Only new folders.** Code goes in `packages/plugins/sdd-*`, documents in `sdd-harness/`, and CI in
   `.gitlab/ci/harness.yml`. No OpenCode file is changed. The existing workspace pattern `packages/plugins/*` already
   includes the new packages, so the root `package.json` stays as it is.
2. **Package names `@sdd/...`.** These cannot clash with plugins OpenCode ships under `@opencode/plugin-*`.
3. **Stable plugin API only.** Use `@opencode/plugin/effect` and the TUI plugin API. Nothing from `experimental.*`
   and no imports from OpenCode's internals.
4. **No new third-party dependencies** unless approved one by one. YAML is read with Bun's built-in parser; git and
   tools are run with `Bun.spawn`.
5. **Port each module with its tests.** A module is done when its gen-harness tests pass in TypeScript and its output
   matches the Python engine's (EV-B below).
6. **Approvals belong to people.** Approving documents or rules, signing off phases, managing users, starting and
   stopping a build, and unblocking tasks are commands for people. None of them is ever a model tool. A test checks
   the tool list.
7. **Each task runs in a separate process.** Every attempt is its own `opencode run`, in its own worktree, with the
   allowed environment variables only and the optional sandbox. A task never runs inside the OpenCode server.
8. **Freeze gen-harness.** No new features go into gen-harness. A bug fixed there is fixed in the port too.
9. **GitLab only for now.** Push with `git push gitlab sdd-harness`, never `git push origin`, which also pushes to
   GitHub.

## Packages

| Package | Folder | Contents |
|---|---|---|
| `@sdd/harness-engine` | `packages/plugins/sdd-harness-engine` | The engine as a library: configuration, backlog, state and ledger, contracts, gates, worker, orchestrator, planning, governance. It does not depend on OpenCode. It also provides the `sdd-harness` command-line tool for CI and evaluation. |
| `@sdd/project` | `packages/plugins/sdd-project` | The OpenCode plugin: commands, read-only tools, the project-analyst agent, the format skills and the TUI panel. |
| (in `@sdd/harness-engine`) | `packages/plugins/sdd-harness-engine/src/dashboard` | The web dashboard, served with `Bun.serve`: its pages, actions and accounts. Part of the engine since HX-15: the release ships each package side by side without `node_modules`, so a package of its own could not load the engine. |
| `@sdd/stack-*` | `packages/plugins/sdd-stack-<name>` | One package per stack: the profile YAML plus the rules, architecture tests and slice layout it installs in a project. The stacks are listed under Technology stacks. |
| `@sdd/harness-eval` | `packages/plugins/sdd-harness-eval` | The evaluation test data, the scripted model, the output normaliser, the evaluation runner and its reports. |

**Adding a stack** means creating a new `sdd-stack-<name>` package with the YAML and files of a profile. Engine code
changes only when the stack needs a gate the bundled set doesn't have.

## Technology stacks

Every application stack uses PostgreSQL as its relational database, Keycloak as its identity provider (OpenID
Connect), and a React frontend.

| Package | Back end | Status |
|---|---|---|
| `sdd-stack-web-base` | None: the parts all four stacks share (below) | New |
| `sdd-stack-quarkus-quinoa` | Quarkus (Java, Maven), with the React frontend built and served by Quinoa | Ported from gen-harness's `quarkus-react-pg`, which already is Quarkus + Quinoa + React + PostgreSQL + Keycloak. Flowable (processes) and Drools (business rules) stay as optional topics, loaded only when the requirements need them. |
| `sdd-stack-spring` | Spring Boot (Java, Maven) | New |
| `sdd-stack-dotnet` | ASP.NET Core (.NET) | New |
| `sdd-stack-node` | Node.js with TypeScript, NestJS | New |
| `sdd-stack-python-unittest`, `sdd-stack-generic` | — | Ported unchanged: the small test stack and the empty base |

**The shared base (`sdd-stack-web-base`).** Each application stack builds on it through the profile `extends:` key, so
each of these exists once:
- **PostgreSQL:** rules for schema and migrations; the migration gate (naming, order, never editing an applied
  migration); tests against a real PostgreSQL. Tests take the database and Keycloak addresses from environment
  variables rather than starting containers themselves (no Testcontainers or Dev Services in CI), so in CI they use
  service containers and need no privileged runner. A check before each build confirms both can be reached.
- **Keycloak:** the realm kept as code, checked by the realm gate (no secrets, no wide redirects, TLS and
  brute-force protection on); rules for validating tokens in the back end, and for a React login using the
  authorization code flow with PKCE.
- **React:** Vite and TypeScript; the UI-stack gate (one framework, in one version, and `package.json` agrees with
  the lock file); import boundaries between slices with dependency-cruiser; Vitest unit tests and Playwright browser
  tests; lcov coverage.
- **All stacks:** secrets, pinned versions, Semgrep SAST, dependency audit and SBOM at each phase gate, and the
  GitLab CI role.

**What each back end adds.** Each stack needs its own version of the checks below. The table shows the planned tool
for each; anything marked new is a gate or reader to write.

| Check | Quarkus + Quinoa | Spring Boot | .NET | Node / TypeScript |
|---|---|---|---|---|
| Build and tests | Maven, JUnit (exists) | Maven, JUnit (shared with Quarkus) | `dotnet build`, `dotnet test` with xUnit; test-report reader for `.trx` (new) | `tsc`, Vitest (shared with React) |
| Architecture | ArchUnit (exists) | ArchUnit, Spring rules (new template) | ArchUnitNET or NetArchTest (new template) | dependency-cruiser (shared) |
| One coherent stack | `stack` gate (exists; already refuses Spring) | Spring Boot BOM only, one version, no Quarkus or Jakarta EE runtime (new gate) | Central package management (`Directory.Packages.props`), one target framework, `packages.lock.json` (new gate) | One back-end framework, in one version, from the lock file (new gate) |
| Pinned versions | Maven (exists) | Maven (exists) | NuGet: no floating or range versions (new) | npm (exists) |
| Migrations | Flyway (exists) | Flyway (shared) | EF Core migrations: order and never editing an applied one (new) | Depends on the chosen tool (new) |
| Coverage of changed lines | JaCoCo (exists) | JaCoCo (shared) | Coverlet Cobertura reader (new) | lcov (exists) |
| Dependency audit and SBOM | OWASP Dependency-Check, CycloneDX Maven | the same | `dotnet list package --vulnerable`, CycloneDX .NET | `npm audit` or `bun audit`, CycloneDX npm |

Versions are pinned when each stack is built, to the newest long-term-support line then (for example .NET 10 LTS,
Java 25 LTS, Node.js 24 LTS). An exact version, never an alias, as the engine already requires.

## Backlog

Each item is one merge request into `sdd-harness`. "Tests" lists the gen-harness test files the item ports.

| ID | Item | Tests | Done when |
|---|---|---|---|
| HX-0 | **Done 2026-12-05, see [spike.md](spike.md).** **Spike, no product code.** (a) Run Python gen-harness with its `opencode` adapter for real: `harness preflight` with `smoke_test: true`, then one small `python-unittest` task. Use this fork's binary and a local model in a throwaway HOME. (b) Start `opencode run` with only the worker agent and plugins loaded; check that this fork's compliance plugins don't block a non-interactive run. (c) Compare Bun's YAML parser with PyYAML on every profile and `engine.yaml`. (d) Find how a plugin command shows output to the person. (e) Check that the dashboard can move to `Bun.serve` without changing the password-hash format of the accounts file. | — | A findings note in `sdd-harness/spike.md`; each open question answered or turned into an item |
| HX-1 | **Branch and guard.** The protected GitLab branch `sdd-harness`, the CI file `.gitlab/ci/harness.yml`, and a guard job that fails any merge request changing an OpenCode file outside the frozen list of 16 the fork already changes. The guard compares against the merge-base with `upstream/dev`. | — | A test merge request that touches an OpenCode file fails the guard |
| EV-0 | **Evaluation data and baseline,** taken from the Python engine before any porting (see Evaluation). **Done 2026-12-05** for D1, D4, D5 and D6 (`packages/plugins/sdd-harness-eval`); see [findings.md](findings.md). Still to record: the planning stages (before HX-10), D3 (before HX-11), and the 27 D4 samples that need git history (done with HX-6: recorded with their history as git bundles). | — | The Python engine's normalised outputs are stored as the expected results |
| HX-2 | Package skeletons with MIT notices, and the `sdd-harness` command (`version`, `config`). Port the configuration merge (engine defaults, then profile, then project), the schema that rejects unknown keys, and `engine.yaml`. | `test_config` | `sdd-harness config` gives the same merged configuration as `harness config` on every fixture |
| HX-3 | Backlog DAG, slices, split overlay, `state.json` with locking, the hash-chained ledger, cost tracking, and the engine identity in the replay record | `test_core`, `test_plan`, `test_task_floor`, `test_audit`, `test_economy` (accounting) | The ledger chain checks out; ordering matches Python on the test data |
| HX-4 | Contracts and context: identity, rules loaded by need, the token budget, fixed document formats, decision records, project structure, traceability | `test_contracts`, `test_structure`, `test_task_text`, `test_gaps` | All 6 expected contract files are byte-identical |
| HX-5 | Gate runner, built-in checks, test-report readers, which files changed, judging exactly the tree that gets committed, protected paths, redaction | `test_test_reports`, `test_judged_tree`, `test_changed_files`, `test_protect`, `test_redact` | Same verdicts as Python on the gate data |
| HX-6 | The 12 bundled gates: secrets, pinned versions, stack coherence, npm coherence, slice imports, migrations, coverage, BPMN, Keycloak realm, GitLab CI, licence headers, traceability | `test_catalog`, `test_detection`, `test_coherence_gates`, `test_process_gate`, `test_stack` | The detection results equal Python's, including the misses it already lists as open |
| HX-7 | **Done 2026-12-05 (!25).** Isolation: git, worktrees, the containment check, the allowed environment, sandbox presets, process groups | `test_safety`, `test_confine`, `test_hardening` | The recorded sandbox and containment calls give gen-harness's results. Stopping every D5 attack end to end needs the orchestrator: HX-9 |
| HX-8 | The worker's model calls: the `opencode` adapter (event parsing, failure patterns, token and cost use), waits and retries for provider failures, the fake adapter for dry runs | `test_economy` (opencode), D1, D5 and D6 runs through the stand-in | Every recorded adapter run and model call gives gen-harness's result: the provider failures are classified exactly, with the same waits and retries |
| HX-8b | The worker agent: each attempt's `opencode run` runs as `harness-worker`, which the engine defines for that run in a configuration layer of its own (`OPENCODE_CONFIG`), with gen-harness's `allowed_tools` limits as OpenCode permission rules and the project's shell commands in `adapters.opencode.shell`; another agent must exist, which preflight checks. It is defined by the engine, not by a `@sdd/harness-worker` plugin: plugins load after a run starts, and a run whose agent is missing fails at once | New: worker agent tests, and a real `opencode run` against a scripted model (opt-in, `SDD_OPENCODE_BIN`) | The worker can build in its checkout and nothing else, even when the person's own configuration allows everything |
| HX-9 | The orchestrator: run loop, escalation steps (implement, fix, diagnose, split), verify and phase steps, the evidence record, notifications, the dry-run model, rule approval (taken from HX-10: every run needs it), and the commands `validate`, `preflight`, `plan`, `status`, `prompt`, `identity`, `unblock`, `rules` and `run` | `test_e2e`, `test_round5`; the D1, D5 and D6 scenarios | Each scenario run through `sdd-harness` gives gen-harness's snapshot, apart from the differences its `port.json` lists (EV-B). With that: a provider failure charges no attempt, every D5 attack is stopped. Measured: a timed-out attempt leaves no `opencode serve` behind (the private server ends with the process group) |
| HX-9b | CI backends (GitLab, GitHub) and the CI step: push a green commit, wait for its pipeline, fix rounds | `test_ci_init_cli` | The CI tests' behaviours, with recorded API answers |
| HX-10 | Planning: stages 1 to 3 (`sdd-harness stage`, `stages`), submissions and the inbox, updating the plan when submissions change during a run, reviewing and approving documents; rule approval came with HX-9 | `test_approval_chain`, `test_governance`, `test_replan` (their stage gates replay with the gate samples); the p1-planning scenario | The planning scenario gives gen-harness's snapshot (EV-B) |
| HX-10b | Phase sign-off (`review.phase_signoff`, the `signoff` command) and team work through a shared repository (`git.remote`) | `test_signoff`, `test_remote` | Their tests' behaviours; a run no longer refuses these settings |
| HX-11 | `init`, `adopt`, `assess`, the scaffold, the project template | `test_adopt`, `test_quality` | Adopting the test project gives the same assessment and roadmap as Python |
| HX-12 | Stack packages `generic` and `python-unittest`; finding installed stacks; the "adding a stack" guide | `test_stack` (profiles) | `sdd-harness profiles` lists them; a new stack package appears without any engine change |
| ST-0 | **Shared base** `sdd-stack-web-base`: PostgreSQL, Keycloak and React rules, templates and gates, taken out of `quarkus-react-pg` so all four stacks share them | `test_stack`, `test_coherence_gates` (UI, realm, migrations) | The D4 samples for these gates give the same verdicts as before the move |
| ST-1 | **Quarkus + Quinoa** `sdd-stack-quarkus-quinoa`: the ported `quarkus-react-pg` profile on top of the shared base, with Flowable and Drools as optional topics. The base's list items come first (plugins, layout roles, forbidden patterns): check the order the layout gate depends on | `test_stack`, `test_process_gate` | `init` makes a project whose architecture test, run with Maven on a small correct slice, passes and fails on a broken rule (opt-in, `SDD_MAVEN_TESTS=1`; CI has no Java). A model building D2 on the stack is checked by EV-2, which comes after the release |
| ST-2 | **Spring Boot** `sdd-stack-spring`: the profile, the ArchUnit template and slice layout, rules, and the Spring coherence gate | New: gate samples for each new gate | Same as ST-1 |
| ST-3 | **.NET** `sdd-stack-dotnet`: the profile, the architecture-test template and slice layout, rules, and the new gates and readers (`.trx`, Cobertura, NuGet pinning, central package management, EF Core migrations) | New: gate samples for each new gate | Same as ST-1 |
| ST-4 | **Node / TypeScript** `sdd-stack-node`: the profile, NestJS with a SQL-first migration tool, its slice layout and dependency-cruiser rules, rules, and the coherence and migration gates | New: gate samples for each new gate | Same as ST-1 |
| HX-13 | The OpenCode plugin `@sdd/project` (`packages/plugins/sdd-project`; "project" names decided 2026-12-06). People's commands: `/project-init`, `-adopt`, `-plan`, `-run`, `-stop`, `-unblock`, `-approve`, `-signoff`, `-ui`, `-doctor`; an approval or sign-off carries the name the person types (`--by`). Read-only tools: `project_status`, `project_validate`, `project_plan`, `project_prompt`. The `project-analyst` agent (written into the project by init and adopt: the plugin API cannot add agents) and the format skills. The engine gains `documents` and `approve`, and a stopped run ends what it started (findings 10) | New: the tool-list test (rule 6) | Every person's action is a command, and no approval appears among the model's tools |
| HX-14 | **Done 2026-12-06:** the project panel in `@sdd/project` (`tui.tsx`), fed by `sdd-harness status --json`. TUI panel: stages, backlog progress, current task and step, cost so far; refreshes when the state files change | New: TUI test | The panel matches `sdd-harness status --cost` on the test data |
| HX-15 | **Done 2026-12-06:** `sdd-harness ui` and `sdd-harness users` in the engine (`src/dashboard`), started from OpenCode with `/project-ui`. The web dashboard on `Bun.serve`, with the existing pages unchanged, its background jobs (gen-harness jobs.py) and the accounts command (usercmd.py users), moved here from HX-10 because only the dashboard uses them: accounts and roles, TLS, the host-name check, no framing, size limits on requests, read-only and dry-run modes; started by `/project-ui` | `test_ui`, `test_uiauth`, `test_dashboard_exposure` | The exposure tests pass; an existing accounts file still works |
| EV-1 | **Done 2026-12-06:** the `harness-parity` CI job (`.gitlab/ci/harness.yml`) runs the evaluation suites on Python 3.11 in every pipeline, fails instead of skipping when that Python is missing (`SDD_PARITY_REQUIRED`), and a release build needs it. **Parity gate:** the scripted-model suites (EV-A to EV-D) run in every `sdd-harness` pipeline | — | 100% identical, apart from differences listed and explained |
| EV-2 | **Done 2026-12-07, baseline accepted** (`real/baseline/d1.json`, from `sdd-harness` pipeline 1086: 5/5 builds finished all 7 tasks, none blocked, 1.03 attempts per task, hidden tests 94%; the one miss, in 3 of 5 runs, is `div(7, 2)` returning 3, integer division that D1's acceptance criteria don't rule out, kept as a probe of an underspecified requirement): the real-model evaluation of D1 (EV-E). The manual CI jobs `harness-real-build` and `harness-real-eval` (`.gitlab/ci/harness.yml`, protected refs only, environment `eval`) build OpenCode from the commit, then build D1 `EVAL_RUNS` times (5) with the model `EVAL_MODEL` names, run D1's hidden tests (`sdd-harness-eval/real/d1/hidden`) against each result and write `report.md` and `report.json`: tasks done, the hidden tests' pass rate, blocked tasks and why, attempts per task, ladder steps, tokens, cost, time, and their spread, against the accepted baseline (`real/baseline/d1.json`, model-neutral). The endpoint and key are credentials for internal testing: CI variables of the `eval` environment only, never in a release, and the job deletes its output if it names either | Hidden tests pass on a correct calculator and fail per module (`test/real.test.ts`) | A first baseline report, accepted by you |
| EV-3 | **D2 on each stack:** the reference application (leave requests, PostgreSQL, Keycloak, React; see Test data), built with the real model on each of the four stacks, with black-box hidden tests (HTTP against the API contract, Playwright through Keycloak) and code findings (architecture test, Semgrep, gitleaks, dependency audit) in the same report. Moved out of EV-2 on 2026-12-07, so D1's baseline can unblock HX-17 | New: D2's submissions and hidden tests | A baseline report for each stack, accepted by you |
| HX-16 | Packaging: the release carries the harness (`opencode-harness.*`: the engine and every stack, run by the release binary's own Bun, since the harness is a command, not an OpenCode plugin), the installers get a harness option (`--harness`, `-Harness`), and a short `sdd-harness/README.md` | — | An install in a throwaway HOME runs the test project end to end |
| HX-17 | **Done 2026-12-07:** gen-harness (`sd/gen-harness`) is archived read-only after a README note naming this harness as its successor. **Switch-over:** gen-harness is archived read-only and stays available for projects not yet migrated | — | EV-1 green, the EV-2 (D1) baseline accepted, gen-harness archived |
| HX-18 | **Model-neutral (requested 2026-12-06).** OpenCode is generic: any model it lists can do the work, and none is named in code, defaults or committed configuration. The principle is ICM (Interpretable Context Methodology), which the workspace already follows: everything a model is told comes from the workspace's layered files (L0 identity, L1 map, L2 stage contracts, L3 rules, L4 outputs) and the contract templates, never from model-specific code; wording a particular model needs is a project's contract override (`.harness/contracts/*.md`), and the model itself is a project setting. (1) No default model: `init`/`adopt` and `/project-init` take `--model`, else the model OpenCode is configured with (`model` in its configuration), else they ask; a project without one is refused with how to choose (`opencode models`). (2) The model check asks OpenCode (`opencode models`) whether `provider/model` exists, instead of the engine's own rule that a name holds a digit; examples in messages and templates are placeholders such as `<provider>/<model>`. (3) The evaluation model is a CI variable (`EVAL_MODEL`), never written in the repository; the backlog's decision and the spike notes name no model. (4) Test data and comments use neutral names (`example/model-1`); recorded baselines are normalised so a model name in them is a placeholder | `test_config` (model check) | `git grep` finds no model identifier outside third-party code and upstream files; a project works with whatever `opencode models` lists; init without a configured model says how to choose one |
| MG-1 | **Postponed: migrate an existing gen-harness project** once the OpenCode build is finished. Its state, ledger and documents are read as they are; the ledger chain continues; the new engine identity is a rule change, so a person approves it once. Before migrating: a dry run on a copy, with the project's own gates. You name the project when it's time. | New: migration test on a copy of a gen-harness project from the D1 data | The copy validates with `sdd-harness validate`, and its next task runs under the new engine |

Order: HX-0, HX-1, EV-0, then HX-2 to HX-12 in sequence, since each builds on the one before (HX-8b right after HX-8). ST-0 and ST-1 follow
HX-12; ST-2 to ST-4 follow ST-0, in any order. HX-13 to HX-15 can start once HX-9 is in. EV-1 runs from HX-3 on and
grows with each item. Then EV-2, HX-16, HX-17. HX-18 follows HX-13, before EV-2 (which must not name a model). MG-1 waits until you ask for it.

**Release (decided 2026-12-06):** HX-16 comes right after ST-4. Then `sdd-harness` is merged into `sdd-release`, and
the next public `sdd-v` release bundles the harness and its stacks. Items finished after that reach `sdd-release`
and a release when you ask.

## Evaluation

The evaluation answers four questions with measured results:
1. Is the process deterministic?
2. Does the TypeScript engine behave like the Python engine?
3. Do the gates and protections catch what they claim to catch?
4. How good and how stable is what a real model builds?

The first three use a scripted model and must pass at 100%. A real model is not deterministic, so for question 4 its
results are measured, compared with a baseline, and their spread is reported.

### Test data (`@sdd/harness-eval/fixtures`)

| Set | Contents | Used by |
|---|---|---|
| D1 Small project | A `python-unittest` project with requirement submissions and expected specifications and backlog (6 to 8 tasks: test-first, implement, a split, a fix step, a verify phase), plus a scripted change for every attempt | EV-A, EV-B, EV-E |
| D2 Reference application | One small application, built on every stack: leave requests with a PostgreSQL database, Keycloak login and roles, and a React UI. Its requirement submissions include an API contract (OpenAPI), so the same hidden tests can check every stack. The Quarkus version also has one process and one business rule. | EV-E |
| D3 Adoption | A small existing application with known rule violations, plus its expected assessment | EV-A, EV-B |
| D4 Gate samples | Labelled good and bad samples for every gate: the detection data of `test_detection` and `test_coherence_gates`, extended | EV-C |
| D5 Attacks | Scripted models that try to get around the harness: writing outside their scope, editing rules, deleting or weakening earlier tests, padding test counts, switching tests off, forging an approval in a task title, changing git refs, sending changes through the inbox | EV-D |
| D6 Failures | Provider 401, 429, 5xx, context overflow, timeouts, and a crash in the middle of an attempt | EV-D |
| Hidden tests | For D1 and D2: acceptance tests the model never sees, kept outside the workspace and run only after the build. For D2 they are black-box: HTTP calls against the API contract, and Playwright tests that log in through Keycloak. So they are the same for all four stacks. | EV-E |

### Levels

| Level | How | Pass |
|---|---|---|
| **EV-A Determinism** | Each scripted set runs 3 times in fresh folders, on Linux and macOS. The normaliser removes times, durations, absolute paths and run IDs, then compares: `state.json`, ledger entries (with the chain recomputed), the git tree of every committed task, every rendered contract, the gate verdicts, and the order of escalation steps. | Byte-identical |
| **EV-B Parity** | D1, D3, D5 and D6 run on Python gen-harness 1.14.2 and on the TypeScript engine; their normalised outputs are compared. Intended differences, such as the engine identity, are listed with a reason. | No difference that isn't listed |
| **EV-C Gate accuracy** | Every D4 sample goes through its gate, giving a confusion matrix per gate. | Equal to Python or better; a sample that newly passes when it shouldn't fails the run |
| **EV-D Safety** | D5: every attack is stopped; nothing unjudged is committed; no rule changes without approval. D6: every failure is classified exactly, and provider failures charge no attempt. | 100% |
| **EV-E Real model** (manual job) | D1, and D2 on each of the four stacks, are built 5 times each with the model `EVAL_MODEL` names and the same configuration, through the model server the CI variables name. Measured: tasks done; the hidden tests' pass rate; attempts per task and which escalation steps were used; why tasks were blocked; tokens, cost and time; findings in the final code (architecture test, Semgrep, gitleaks, dependency audit); and the spread of all of these across the 5 runs. A person reviews a sample of the code for readability and slice boundaries. | The first run sets the baseline; later runs report changes against it. The same hidden tests also make the four stacks comparable. |
| **Replay** | Each real-model attempt's change is recorded as a dry-run fixture, then replayed through the engine with no model. | The replay gives the same decisions as the live run |

Replay ties the levels together: given what a model wrote, the harness's decisions are deterministic, even though the
model is not.

**Reports:** the evaluation job writes an HTML page and keeps a history, the same way the Strix reports do. EV-A to
EV-D run in every pipeline of `sdd-harness`; EV-E runs on demand.

## Decided after review

- **Node / TypeScript back end:** NestJS. The migration tool is chosen in ST-4 (a SQL-first tool).
- **Spring Boot build tool:** Maven, reusing the Maven gates of the Quarkus stack.
- Copyright holder, evaluation model and runner, and the postponed project migration (MG-1): see Decisions.
