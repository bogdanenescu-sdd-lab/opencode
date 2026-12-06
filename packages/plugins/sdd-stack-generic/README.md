# @sdd/stack-generic

The stack-neutral stack of the SDD build harness: no knowledge of a language or a build tool. Ported from gen-harness
1.14.2's `generic` profile (HX-12 in [sdd-harness/BACKLOG.md](../../../sdd-harness/BACKLOG.md)). On its own it keeps
the gates that need no stack knowledge (scope, locked files, placeholders, size, secrets, the pipeline file); the tests
gate needs a command, so a real project uses a stack that extends this one.

## Adding a stack

A stack is a package; the engine is not changed. `sdd-harness profiles` lists the stacks installed next to the
engine, and `sdd-harness init --profile <name>` uses one.

**1. The package.** A folder `sdd-stack-<name>` next to `sdd-harness-engine` (in this repository:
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
sdd-harness profiles                                       # the new stack is listed
sdd-harness init --profile <name> --name Demo              # in an empty git repository
sdd-harness config && sdd-harness validate && sdd-harness preflight
```

Then build one small task with it (`sdd-harness run`) and look at the tests gate's counts in the evidence.

## Licence

MIT, Copyright (c) 2026 Shift Digital Developers SRL. See [LICENSE](LICENSE).
