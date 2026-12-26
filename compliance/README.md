# EU compliance

Settings and plugins that help an organisation run OpenCode under the GDPR and the EU AI Act. They keep AI processing with providers and regions the organisation approved, limit what OpenCode sends to outside services, and record what happened.

| Control                                                          | Settings file (system configuration folder) | Without the file                    | Adds                                                                                          |
| ---------------------------------------------------------------- | ------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------- |
| [EU profile](#the-eu-profile)                                    | `opencode.jsonc`                            | OpenCode's own defaults             | Provider allow list, no web search, sharing or update checks, approval of each fetch          |
| [eu-residency](../packages/plugins/eu-residency/README.md)       | `eu-residency.jsonc`                        | Off (Azure sign-in still available) | Hides models outside the policy, checks regions and endpoints, records egress                 |
| [audit-trail](../packages/plugins/audit-trail/README.md)         | `audit-trail.jsonc`                         | Off                                 | Hash-chained metadata record, `/audit-verify`, optional OpenTelemetry copy                    |
| [data-protection](../packages/plugins/data-protection/README.md) | `data-protection.jsonc`                     | Off                                 | Masks personal data, screens tool output, session retention, `/gdpr-export`, `/gdpr-erase`    |
| [ai-oversight](../packages/plugins/ai-oversight/README.md)       | `ai-oversight.jsonc`                        | Off, except `/compliance`           | AI use notice (`/ai-notice`), approval of high-impact actions, commit trailers, `/compliance` |

Each plugin reads its file from the system configuration folder, or from the file named in an environment variable for a trial: `OPENCODE_EU_RESIDENCY_POLICY`, `OPENCODE_AUDIT_TRAIL`, `OPENCODE_DATA_PROTECTION` or `OPENCODE_AI_OVERSIGHT`. Every settings file rejects keys it doesn't know. A file that can't be read is reported in the server log, and what follows differs by plugin: EU residency hides every model; the audit trail records with its defaults, in the default folder and without the export; data protection masks and fences with its defaults, without retention; AI oversight turns its controls off rather than show wording nobody wrote.

They are technical controls. They do not make an organisation compliant by themselves: the data processing agreements with providers, the record of processing, the data protection impact assessment and the AI Act risk classification remain the organisation's work.

## The EU profile

[`eu-profile.jsonc`](eu-profile.jsonc) is an OpenCode configuration for an organisation's administrators to install as the **system configuration**. OpenCode loads it last, and its policies are evaluated first, so users and projects cannot override it.

| Setting                                              | Effect                                                                                                                                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `"update": "disable"`                                | No update checks against opencode.ai; updates come from your release process.                                                                                                                    |
| `"share": "disabled"`                                | No session sharing.                                                                                                                                                                              |
| `"websearch": false`, `websearch.use` denied         | No web search, which would send queries to search providers outside the EU.                                                                                                                      |
| `provider.use` `*` denied, then allowed per provider | Only providers named in the profile can be used. Local and self-hosted servers (`local`, `ollama`, `lmstudio`, `vllm`) are allowed. Cloud providers are listed but commented out until approved. |
| `integration.connect` denied                         | No new integration connections, such as the OpenCode Console. Providers configured with keys or environment variables still work.                                                                |
| `webfetch` permission `ask`                          | A person approves each URL the model wants to read.                                                                                                                                              |

The free OpenCode models are denied with every other provider not on the list, since they run outside your organisation's agreements.

### Installing it

With the installer, on a release from `sdd-v1.6.0` on:

```sh
curl -fsSL https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.sh | bash -s -- --eu-profile
```

```powershell
# From an Administrator PowerShell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/bogdanenescu-sdd-lab/opencode/sdd-release/install-sdd.ps1))) -EuProfile
```

The installer downloads `opencode-eu-profile.jsonc`, `opencode-eu-residency.jsonc`, `opencode-audit-trail.jsonc`, `opencode-data-protection.jsonc` and `opencode-ai-oversight.jsonc` from the release and checks them against `checksums.txt`. It writes the profile as the system configuration. In the same folder it writes the [EU residency policy](eu-residency.jsonc) as `eu-residency.jsonc`, the [audit trail settings](audit-trail.jsonc) as `audit-trail.jsonc`, the [data protection settings](data-protection.jsonc) as `data-protection.jsonc`, and the [AI oversight settings](ai-oversight.jsonc) as `ai-oversight.jsonc`:

| System  | Path                                                   |
| ------- | ------------------------------------------------------ |
| macOS   | `/Library/Application Support/opencode/opencode.jsonc` |
| Linux   | `/etc/opencode/opencode.jsonc`                         |
| Windows | `%ProgramData%\opencode\opencode.jsonc`                |

An existing `eu-residency.jsonc`, `audit-trail.jsonc`, `data-protection.jsonc` or `ai-oversight.jsonc` is always kept, whoever wrote it. On macOS and Linux the installer asks for an administrator password with `sudo` when that folder isn't writable. On Windows it needs an Administrator PowerShell.

The installer protects an organisation's own settings:

- **Your own system configuration:** if that folder already holds an `opencode.json` or `opencode.jsonc` it didn't write, it stops. Merge the profile's settings into that file by hand.
- **Running it again:** an EU profile it installed before is kept as it is, because it may list the providers you approved since.
- **Uninstalling:** the profile and the four settings files are kept. Delete them by hand.

To deploy them without the installer, copy `eu-profile.jsonc` as `opencode.jsonc`, plus `eu-residency.jsonc`, `audit-trail.jsonc`, `data-protection.jsonc` and `ai-oversight.jsonc`, to the folder above with your device management tool, such as Intune, Jamf or Ansible. On macOS, OpenCode also reads managed preferences (`ai.opencode.managed`) from an MDM profile. Those take the same settings as JSON keys.

### Approving a provider

Allow a provider only after your organisation has:

1. signed its data processing agreement, with the EU or EEA as the processing location; and
2. configured it so that prompts are processed in the EU.

Then remove the leading `//` from its line in both files: the system configuration and `eu-residency.jsonc`. In the residency policy, also replace the `evidence` placeholder with where the decision is recorded. The profile notes what "processed in the EU" means for each one:

| Provider                                                             | Keep processing in the EU by                                                                                                       |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `azure`                                                              | Data Zone EU deployments, or Standard / Regional deployments in an EU region. Global deployment types may process anywhere.        |
| `amazon-bedrock`                                                     | `AWS_REGION` in an `eu-*` region, with regional model IDs or `eu.` inference profiles. Without a region OpenCode uses `us-east-1`. |
| `google-vertex`                                                      | A `europe-*` location or the `eu` multi-region. `global` may process anywhere.                                                     |
| `sap-ai-core`                                                        | A subaccount in an EU region.                                                                                                      |
| `mistral`, `scaleway`, `ovhcloud`, `stackit`, `infomaniak`, `berget` | Providers based and hosting in the EU; check the contract and the models you use.                                                  |

Being listed is not a statement that a provider is compliant. Contracts, regions and model availability change; check them when you approve a provider and when you review the list.

The [`eu-residency` plugin](../packages/plugins/eu-residency/README.md) adds a second check at the model level. It hides the models of every provider its policy doesn't name, including providers that plugins add, which `provider.use` policies can miss when the plugin loads after them. For Amazon Bedrock it also checks the region and hides inference profiles that route outside the EU. For Google Vertex AI it checks the location, so `global` is hidden. For Azure it reads the resource's region and each deployment's type from Azure Resource Manager, so Global deployments are hidden. For self-hosted and OpenAI-compatible servers it checks the endpoint's address against approved names, ranges, or your private network. It also keeps a six-month record of the hosts model requests actually went to, with no content, and flags any request to a model the policy hides. For Azure it can sign in with a managed or workload identity, so no API key has to be stored.

### Requests OpenCode still makes

With the profile installed, OpenCode still contacts:

| Destination                                             | What is sent                                                            | How to stop it                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| The providers you allowed                               | Prompts, files and tool output in the conversation                      | Your provider choice and its region                                                     |
| `models.opencode.ai`                                    | A request for the public model catalog: no prompts, but your IP address | Set `OPENCODE_DISABLE_MODELS_FETCH=1`; OpenCode then uses the catalog it ships with     |
| URLs the model fetches with `webfetch`                  | The URL                                                                 | Each one is approved by a person; deny `webfetch` in `permissions` to remove it         |
| MCP servers you configure                               | What their tools receive                                                | Only configure servers your organisation approved, or deny them with `mcp.use` policies |
| A Langfuse server, if the langfuse plugin is configured | Traces; prompts and answers only with `captureContent`                  | Point it at a Langfuse instance hosted in the EU                                        |

OpenCode has no product analytics or error reporting. OpenTelemetry export is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

## The audit trail

The [`audit-trail` plugin](../packages/plugins/audit-trail/README.md) keeps a local, append-only record of sessions, prompts, model requests and responses, tool calls, and permission requests and decisions. It names who acted (user and host) and when. Every entry is metadata: no prompt, answer, tool content, file path or error message is written. Session IDs are hashed, so the record can stay when a session is erased. Lines are hash-chained and `/audit-verify` checks them, including files removed by hand, and the record is kept for 180 days by default (`retentionDays`). A copy can go to an OpenTelemetry collector in your EU region, so one is kept off the machine.

## Data protection

The [`data-protection` plugin](../packages/plugins/data-protection/README.md) masks personal data in every request before it reaches the model: emails, international phone numbers, IBANs, card numbers, public IPv4 addresses and the national identification numbers of all 27 EU member states. The model sees placeholders such as `[EMAIL_1]`, and the session keeps the original. Detectors check checksums and ranges, so code and timestamps are left alone. In `warn` mode it only logs counts by kind. It also screens tool output, such as web pages, files and MCP results, for instructions aimed at the model (prompt injection), and fences it as data or withholds it. With a retention period set, it removes sessions inactive for longer. `/gdpr-export` and `/gdpr-erase` answer a person's request for a copy or erasure of their data, for one session, every session, or the sessions that mention them.

## Langfuse

The [`langfuse` plugin](../packages/plugins/langfuse/README.md) sends traces to a Langfuse you choose. Deleting a session, by hand, with `/gdpr-erase` or through retention, deletes its traces there too, retried until Langfuse confirms none are left. The plugin warns when its host is a Langfuse Cloud region outside the EU. Use `https://cloud.langfuse.com` (EU) or a Langfuse hosted in the EU, and leave `captureContent` off unless prompts and answers may be stored there.

## AI oversight

The [`ai-oversight` plugin](../packages/plugins/ai-oversight/README.md) shows each person a notice on using AI when they open the terminal UI, for AI literacy and informing workers under AI Act Articles 4 and 26(7). It records who acknowledged which version, and asks again when the wording changes. It also marks each commit OpenCode's agent makes with a trailer such as `AI-Assisted: opencode <provider>/<model>`, for marking AI-generated content under Article 50(2), while the repository's own git hooks keep running. With `highImpact`, a person approves each high-impact action every time, such as a push, a publish, an infrastructure change, `sudo` or a recursive delete, for human oversight under Article 14. Those actions are refused where nobody can answer, except in `opencode run --auto`, which approves everything itself. The settings file is [`ai-oversight.jsonc`](ai-oversight.jsonc). The releases include it from `sdd-v1.6.0`, and `--eu-profile` installs its settings, which turn on the notice, approval of high-impact actions and commit marking.

## Compliance report and evidence

`/compliance` in the terminal UI, from the [`ai-oversight` plugin](../packages/plugins/ai-oversight/README.md#compliance-report), shows the state of every control above and the models OpenCode offers, with where each is processed. It exports evidence to a folder:

- a system description;
- inputs to the record of processing (GDPR Article 30);
- inputs to a data protection impact assessment.

It also reports whether a system configuration is installed, whether it is this fork's EU profile, and its SHA-256. The folder holds `system-description.md`, `record-of-processing.md`, `dpia-inputs.md` and `controls.json`, readable by its owner only.

Each control's plugin reports its own state, so the report shows what is in force. A control that isn't installed or hasn't loaded is shown as such, not as off. Fields only the organisation can fill, such as the controller, purposes and lawful basis, are left for it.

## Known limits

- **Plugin load order.** OpenCode applies `provider.use` policies when providers are listed, in the order plugins load. A provider added by a plugin that loads later, such as the local servers local-discovery finds, can escape them. The `eu-residency` plugin closes this by working on the finished model list. It loads a few seconds after start-up; until then only the profile's own policies apply.
- **Models in a user's own config.** OpenCode applies providers and models defined in config after every plugin, so the `eu-residency` plugin can't hide them. It logs an error naming each one instead. The profile's `provider.use` policies do remove them for denied providers, which is one reason to keep both, and to keep provider definitions out of users' config.
- **No mid-request block.** OpenCode's plugin interface cannot stop a model request once it has started. These controls therefore keep non-compliant providers and models from being registered at all, and record anything unexpected. A hook that can refuse a request would need a change to OpenCode itself, which is proposed upstream rather than made in this fork.
- **Erasure.** Deleting a session removes its messages, but not:
  - the snapshot history OpenCode keeps for undo;
  - lines in OpenCode's log file, which include what was typed on the command line, as with `opencode run`;
  - free space inside its database file.

  Those belong to OpenCode itself and aren't changed here.
