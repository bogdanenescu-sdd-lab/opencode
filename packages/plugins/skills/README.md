# Skills

Brings Claude Code skill features to OpenCode as a plugin, without changing OpenCode itself. OpenCode already loads `SKILL.md` skills, including from `.claude/skills` and `.agents/skills`, but it reads only `name`, `description` and `disable-model-invocation`. This plugin adds the rest.

## Status

| Item  | Feature                                                                | Status  |
| ----- | ---------------------------------------------------------------------- | ------- |
| SK-0  | Spike: what the plugin API can do ([findings](docs/spike/findings.md)) | Done    |
| SK-1  | Reads every skill field and warns about fields it can't apply          | Planned |
| SK-2  | `/skill-name` commands with arguments                                  | Planned |
| SK-3  | Shell command output inside skills                                     | Planned |
| SK-4  | Skills that run in a subagent (`context: fork`)                        | Planned |
| SK-5  | Tool limits per skill (`allowed-tools`, `disallowed-tools`)            | Planned |
| SK-6  | A size budget for the skill list                                       | Planned |
| SK-7  | Keeping used skills after compaction                                   | Planned |
| SK-8  | Subfolder and company-managed skill folders, `paths`                   | Planned |
| SK-9  | Web skills that stay fresh, with sha256 checks                         | Planned |
| SK-10 | `/skills install`                                                      | Planned |
| SK-11 | `/skills doctor`, and the `skills-pack` content plugin                 | Planned |
