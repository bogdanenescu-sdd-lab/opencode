# Audit trail

Keeps a local, append-only record of who used OpenCode for what: sessions, prompts, model requests and responses, tool calls, and permission requests and decisions. Every entry is metadata. Prompts, answers, tool input and output, file paths and error messages are never written. It is part of this fork's [EU compliance](../../../compliance/README.md) controls.

It does nothing until an administrator installs its settings.

## Turning it on

An administrator puts `audit-trail.jsonc` next to OpenCode's system configuration, where the [EU profile](../../../compliance/eu-profile.jsonc) is installed:

| System  | Path                                                      |
| ------- | --------------------------------------------------------- |
| macOS   | `/Library/Application Support/opencode/audit-trail.jsonc` |
| Linux   | `/etc/opencode/audit-trail.jsonc`                         |
| Windows | `%ProgramData%\opencode\audit-trail.jsonc`                |

`install-sdd.sh --eu-profile` and `install-sdd.ps1 -EuProfile` install the [settings this fork ships](../../../compliance/audit-trail.jsonc), which turn the record on with the defaults:

```jsonc
{
  // Where the daily record files go. Default: ~/.local/share/opencode/audit for each user.
  "directory": "/var/log/opencode-audit",
  // Whether each entry names the operating system user and host. Default: true.
  "user": true,
}
```

The file being there is what turns the record on. A file that cannot be read as settings still turns it on, with the defaults, and the server log says what was wrong: for an audit record, recording too much is the safer mistake.

To try it before deploying the system copy, name a settings file in `OPENCODE_AUDIT_TRAIL`:

```sh
OPENCODE_AUDIT_TRAIL=./audit-trail.jsonc opencode --standalone
```

## The record

One file per UTC day, `2026-12-02.jsonl`, with one JSON object per line. Lines are only ever added. The folder is readable by its owner only (`700`), and so are the files (`600`).

```json
{"time":"2026-12-02T07:17:52.739Z","event":"prompt","session":"ca1050068bb8b8ad","user":"ana","host":"laptop-7","source":"user"}
{"time":"2026-12-02T07:17:52.759Z","event":"model.request","session":"ca1050068bb8b8ad","user":"ana","host":"laptop-7","agent":"build","provider":"mistral","model":"mistral-large-latest","step":"msg_2359d0b78001jyUd6pgUJXHY7e"}
{"time":"2026-12-02T07:17:54.102Z","event":"model.response","session":"ca1050068bb8b8ad","user":"ana","host":"laptop-7","step":"msg_2359d0b78001jyUd6pgUJXHY7e","finish":"stop","inputTokens":2000,"outputTokens":400,"cost":0.0042}
```

| `event`                    | Recorded                                                             | Extra fields                                            |
| -------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------- |
| `session.created`          | A session started                                                    | `project`, `parent` (a subagent's session), `agent`     |
| `session.deleted`          | A session was deleted                                                |                                                         |
| `prompt`                   | A prompt was sent, by a person (`user`) or by OpenCode (`synthetic`) | `source`                                                |
| `model.request`            | A request to a model                                                 | `agent`, `provider`, `model`, `variant`, `step`         |
| `model.response`           | Its response                                                         | `step`, `finish`, `inputTokens`, `outputTokens`, `cost` |
| `model.failed`             | A failed request                                                     | `step`, `error` (its kind)                              |
| `session.execution.failed` | A run that failed                                                    | `error` (its kind)                                      |
| `tool.call`                | A tool call                                                          | `tool`, `call`                                          |
| `tool.result`              | Its outcome                                                          | `call`, `outcome`, `error` (its kind)                   |
| `permission.request`       | OpenCode asked for permission                                        | `request`, `action`, `resources` (how many)             |
| `permission.decision`      | The answer                                                           | `request`, `reply` (`once`, `always` or `reject`)       |
| `compaction`               | The conversation was compacted                                       | `reason`                                                |

- **`session` is a hash of the session ID.** It shows which entries belong together without naming the session. The record can then stay when a session is erased at a person's request, as the organisation's legal obligation to keep records requires.
- **`user` and `host`** are the operating system user and computer. They are present unless `"user": false`.

## How it records

OpenCode runs one copy of each plugin for every project folder it has open, and hands each copy every event. One copy records, the first one to see events, so nothing is written twice. Another takes over if that copy unloads. A write that fails is reported in the server log, and the next event is still recorded.

## Coming next

- A hash chain across entries, a `/audit verify` command, and retention, kept six months by default.
- Export through OpenTelemetry to a collector in the EU.

## Turn it off

Remove the settings file, or add `"-opencode.audit-trail"` to `plugins` in the system configuration.
