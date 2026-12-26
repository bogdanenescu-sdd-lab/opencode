# Audit trail

Keeps a local, append-only record of who used OpenCode for what: sessions, prompts, model requests and responses, tool calls, and permission requests and decisions. Every entry is metadata. Prompts, answers, tool input and output, file paths and error messages are never written. It is part of this fork's [EU compliance](../../../compliance/README.md) controls.

It does nothing until an administrator installs its settings. It adds `/audit-verify` to the terminal UI, which checks the record, and reports its state to the [`/compliance` report](../ai-oversight/README.md#compliance-report).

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

| Setting                  | Default                           | Meaning                                                                                       |
| ------------------------ | --------------------------------- | --------------------------------------------------------------------------------------------- |
| `directory`              | `audit` in OpenCode's data folder | Where the daily record files go. Choose a folder your log collection or backup reads.         |
| `user`                   | `true`                            | Whether each entry names the operating system user and host.                                  |
| `retentionDays`          | `180`                             | Days each day's record is kept, from 1 to 3650. See [Retention](#retention).                  |
| `export`                 | none                              | A copy for an OpenTelemetry collector. See [A copy off the machine](#a-copy-off-the-machine). |
| `export.endpoint`        | required with `export`            | The collector's OTLP/HTTP address; `/v1/logs` is added.                                       |
| `export.headers`         | none                              | Headers to send, with `{env:NAME}` read from the environment.                                 |
| `export.intervalSeconds` | `5`                               | Seconds between sends, from 1 to 3600.                                                        |

The file being there is what turns the record on. A file that cannot be read as settings, including one with a key not listed above, still turns it on with the defaults, and the server log says what was wrong: for an audit record, recording too much is the safer mistake. The defaults then apply in full, so a `directory` or `export` in that file is not used until it is fixed, and `/compliance` shows the audit trail as `invalid`.

To try it before deploying the system copy, name a settings file in `OPENCODE_AUDIT_TRAIL`:

```sh
OPENCODE_AUDIT_TRAIL=./audit-trail.jsonc opencode --standalone
```

## The record

Each OpenCode process writes one file per UTC day, `2026-12-02-k3x9q2.jsonl`, named after the day and the process. Each line is one JSON object, and lines are only ever added. The folder is readable by its owner only (`700`), and so are the files (`600`).

```json
{"time":"2026-12-02T07:17:52.701Z","event":"chain.start","previousFile":"2026-12-01-k3x9q2.jsonl","previousHash":"9f2c…","hash":"41ab…"}
{"time":"2026-12-02T07:17:52.739Z","event":"prompt","session":"ca1050068bb8b8ad","user":"ana","host":"laptop-7","source":"user","hash":"c07e…"}
{"time":"2026-12-02T07:17:52.759Z","event":"model.request","session":"ca1050068bb8b8ad","user":"ana","host":"laptop-7","agent":"build","provider":"mistral","model":"model-large-latest","step":"msg_2359d0b78001jyUd6pgUJXHY7e","hash":"5d1e…"}
{"time":"2026-12-02T07:17:54.102Z","event":"model.response","session":"ca1050068bb8b8ad","user":"ana","host":"laptop-7","step":"msg_2359d0b78001jyUd6pgUJXHY7e","finish":"stop","inputTokens":2000,"outputTokens":400,"cost":0.0042,"hash":"e8a0…"}
```

| `event`                    | Recorded                                                             | Extra fields                                                                                               |
| -------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `chain.start`              | The first line of each file                                          | `previousFile` and `previousHash`: the newest other file and its latest line's hash when this file started |
| `session.created`          | A session started                                                    | `project`, `parent` (a subagent's session), `agent`                                                        |
| `session.deleted`          | A session was deleted                                                |                                                                                                            |
| `prompt`                   | A prompt was sent, by a person (`user`) or by OpenCode (`synthetic`) | `source`                                                                                                   |
| `model.request`            | A request to a model                                                 | `agent`, `provider`, `model`, `variant`, `step`                                                            |
| `model.response`           | Its response                                                         | `step`, `finish`, `inputTokens`, `outputTokens`, `cost`                                                    |
| `model.failed`             | A failed request                                                     | `step`, `error` (its kind)                                                                                 |
| `session.execution.failed` | A run that failed                                                    | `error` (its kind)                                                                                         |
| `tool.call`                | A tool call                                                          | `tool`, `call`                                                                                             |
| `tool.result`              | Its outcome                                                          | `call`, `outcome`, `error` (its kind)                                                                      |
| `permission.request`       | OpenCode asked for permission                                        | `request`, `action`, `resources` (how many)                                                                |
| `permission.decision`      | The answer                                                           | `request`, `reply` (`once`, `always` or `reject`)                                                          |
| `compaction`               | The conversation was compacted                                       | `reason`                                                                                                   |

- **`session` is a hash of the session ID,** and so is `parent`. It shows which entries belong together without naming the session. The record can then stay when a session is erased at a person's request, as the organisation's legal obligation to keep records requires.
- **`project`** is OpenCode's project ID.
- **`user` and `host`** are the operating system user and computer. They are present unless `"user": false`.
- **`hash`** chains the lines. It is the SHA-256 of the previous line's `hash` and the line's own JSON without its `hash`; a file's first line follows 64 zeros.

## Checking it

`/audit-verify` in the terminal UI, also in the command palette as "Verify the audit trail", checks the whole folder:

- **Every line against its hash.** A changed, removed, added or reordered line breaks the chain from that line on.
- **Each file's link to the file before it.** A file removed by hand, or lines cut from the end of a file, show at the next file's `chain.start`.
- **The retention log.** `retention.jsonl` is chained the same way, so a file removed on schedule is told apart from one removed by hand.

It reports "Audit trail intact" with the number of entries and files and the folder, or the breaks with their file and line: the first three, and how many more. It reads the same settings file as the server, from the system path or `OPENCODE_AUDIT_TRAIL` in the terminal UI's environment.

The chain shows edits made to the files. It cannot catch someone with write access who rewrites every hash after a change. Against that, keep a copy off the machine with the [export](#a-copy-off-the-machine), or keep the folder on write-once storage.

## Retention

Each day's files are kept for `retentionDays`, 180 by default, and then removed:

- **When:** at start-up and then daily.
- **Logged first:** each removal is written to `retention.jsonl` beforehand, as a `file.removed` line with the file's name (`file`) and its latest hash (`lastHash`).
- **Which files:** a day's files are removed once more than `retentionDays` full days have passed since that day ended.
- **Range:** set `retentionDays` between 1 and 3650 to keep records longer or shorter. Six months is the minimum the EU AI Act asks deployers to keep logs for (Article 26(6)). Your own obligations may be longer.

## How it records

OpenCode runs one copy of each plugin for every project folder it has open, and hands each copy every event. One copy records, the first one to see events, so nothing is written twice. Another takes over if that copy unloads, and continues the same file. Each OpenCode process keeps its own chain, so two processes, such as the background service and `opencode --standalone`, never interleave lines. A write that fails is reported in the server log, and the next event is still recorded.

## A copy off the machine

With `export` in the settings, the plugin also sends the record to an OpenTelemetry collector, such as one in your organisation's EU region. That keeps a copy where users of the machine cannot edit it.

```jsonc
"export": {
  "endpoint": "https://otel.example.eu",
  "headers": { "authorization": "Bearer {env:OPENCODE_AUDIT_TOKEN}" },
  "intervalSeconds": 5,
},
```

- **Format.** Each record line becomes an OTLP log record, sent as JSON over HTTP to `<endpoint>/v1/logs`.
  - The body is the event.
  - Every field, the hash included, is an `audit.*` attribute, so the copy can be checked against the chain.
  - `service.name` is `opencode`, `service.version` is OpenCode's version, and `opencode.audit.run` names the process whose chain the line belongs to.
- **Addresses.** Only `https` endpoints are accepted, or `http` to this machine for a local collector.
- **Tokens.** `{env:NAME}` in a header value is read from the environment, so no token is written in the settings file. A header naming an unset variable turns the export off with an error in the log, rather than sending it empty.
- **Delivery.** Lines are sent every `intervalSeconds` (default 5), up to 500 per request. When the collector can't be reached, the waits double up to five minutes, and the log says when it fails and when it reaches the collector again.
- **The local files stay the complete record.** Up to 10,000 lines wait while the collector is down. Older ones are then dropped from the copy, with an error in the log. Lines still waiting when OpenCode stops get one last try. If that fails, or OpenCode stops abruptly, they are only in the local files.

## Compliance report

`/compliance`, from the [`ai-oversight` plugin](../ai-oversight/README.md#compliance-report), shows the audit trail as `on`, `off` or `invalid`, with the folder, whether entries name the user and computer, the retention period, and the collector's host when the export is running. A collector that receives the copy is listed as a recipient in the evidence.

## Turn it off

Remove the settings file, or add `"-opencode.audit-trail"` to `plugins` in the system configuration.
