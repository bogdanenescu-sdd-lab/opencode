# @sdd/stack-generic

The stack-neutral stack of the project tool, `sdd-stack`: no knowledge of a language or a build tool. Ported from
gen-harness 1.14.2's `generic` profile (HX-12 in [sdd-stack/BACKLOG.md](../../../sdd-stack/BACKLOG.md)). It sets the
gate lists per task kind with the gates that need no stack knowledge (scope, locked files, placeholders, size, secrets,
tests present, headings of documents, the GitLab pipeline file, a failing test before a test-first task's code) and
installs the shared pipeline rules (`_reference/rules/pipelines.md`). The `tests` gate needs a command, so a real
project uses a stack that extends this one.

## Adding a stack

A stack is a package; the engine is not changed. `sdd-stack profiles` lists the stacks installed next to the
engine, and `sdd-stack init --profile <name>` uses one.

**1. The package.** A folder `sdd-stack-<name>` next to `sdd-stack` (in this repository:
`packages/plugins/`), holding:

```
sdd-stack-<name>/
  package.json        "name": "@sdd/stack-<name>", "files": ["profile.yaml", "profile", "README.md", "LICENSE"]
  profile.yaml        the settings of the stack
  profile/            the files `scaffold.files` copies into a project
  README.md
```

The folder name is what makes it a stack: the engine finds `sdd-stack-*/profile.yaml`, and `<name>` is what
`--profile` takes.

**2. `profile.yaml`.** Start from this one. A web stack (PostgreSQL, Keycloak, React) extends `web-base` instead
and adds only its back end and its folders: see [sdd-stack-web-base](../sdd-stack-web-base/README.md).

```yaml
extends: generic                     # gate lists per task kind, the secrets and pipeline gates, pipelines.md

gates:
  commands:
    tests: "<run the tests that match {tests}>"      # {tests} is the task's test selector
    suite: "<run every test>"
  test_globs: ["<where test files live>"]
  reporter:                          # how the tests gate reads the counts from the output
    type: output-regex
    patterns: {tests: "<count of tests run>", failures: "...", errors: "...", skipped: "..."}
  max_lines: {<extension>: 300}
  forbidden_patterns: ["<placeholders and switched-off tests of the language>"]

backlog_rules:
  gate_profiles:
    phase: [suite]                   # lists replace the inherited ones; `key+:` appends instead

adapters:
  opencode:
    shell: ["<test command> *"]      # the commands the worker agent may run; every other one is refused

project:
  vars: {role: "<the engineer the model plays>", test_selector_example: "<a selector>"}

scaffold:
  ignore: ["<what the tools write>"] # added to the project's .gitignore
  files:
    _reference/rules.md: rules.md    # destination in the project: source under profile/
```

Every setting and its default is in the engine's `defaults/engine.yaml`; an unknown or mistyped key is refused when
the configuration is loaded. `sdd-stack-python-unittest` is a complete example.

**3. The files.** `scaffold.files` sources are relative to the `profile/` folder of the profile that names them, so
a stack that extends `generic` still gets `generic`'s `rules/pipelines.md` and can replace it by naming the same
destination. `_reference/rules.md` holds the rules every task gets; `_reference/rules/<topic>.md` the rules of one
topic.

**4. Check it.**

```sh
sdd-stack profiles                                       # the new stack is listed
sdd-stack init --profile <name> --name Demo              # in an empty git repository
sdd-stack config && sdd-stack validate && sdd-stack preflight
```

Then build one small task with it (`sdd-stack run`) and look at the tests gate's counts in the evidence.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
