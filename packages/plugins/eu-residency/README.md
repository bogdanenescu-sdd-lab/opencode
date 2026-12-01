# EU residency

Hides every model whose provider is not in an organisation's EU residency policy, so OpenCode only offers models the organisation approved for processing in the EU. It is part of this fork's [EU compliance](../../../compliance/README.md) controls.

It does nothing until an administrator writes a policy.

## The policy

An administrator keeps `eu-residency.jsonc` next to OpenCode's system configuration, where the [EU profile](../../../compliance/eu-profile.jsonc) is installed. `install-sdd.sh --eu-profile` and `install-sdd.ps1 -EuProfile` install the [policy this fork ships](../../../compliance/eu-residency.jsonc), which allows local and self-hosted servers and lists the EU-based providers commented out, for an administrator to approve:

| System  | Path                                                       |
| ------- | ---------------------------------------------------------- |
| macOS   | `/Library/Application Support/opencode/eu-residency.jsonc` |
| Linux   | `/etc/opencode/eu-residency.jsonc`                         |
| Windows | `%ProgramData%\opencode\eu-residency.jsonc`                |

```jsonc
// Approved by the data protection officer on 2026-12-01.
{
  "providers": {
    "local": { "rule": "trusted" },
    "mistral": { "rule": "trusted", "evidence": "https://legal.example.com/dpa/mistral" },
  },
}
```

Each key is a provider ID, as model references show it (`mistral/mistral-large-latest` is provider `mistral`). The rule says why its processing stays in the EU:

| Rule      | Meaning                                                                                                                                |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `trusted` | The organisation checked the provider's contract and set-up itself, such as a provider that hosts only in the EU, or a server it runs. |

`evidence` is optional: where the decision is documented, such as the data processing agreement.

Rules that check a provider's region and deployment type for Amazon Bedrock, Google Vertex AI and Azure, and the address of self-hosted servers, come in the next releases.

To try a policy before deploying the system copy, name it in `OPENCODE_EU_RESIDENCY_POLICY`:

```sh
OPENCODE_EU_RESIDENCY_POLICY=./eu-residency.jsonc opencode --standalone
```

## What it does

- **A provider the policy does not name has its models hidden.** That includes providers a plugin adds, such as the local servers the local-discovery plugin finds. Without models a provider can't be picked.
- **An invalid policy hides every model,** and the server log says why: unreadable JSON, a misspelt key, or an unknown rule. A typo never quietly allows everything.
- **The server log names each provider it hides**, with the reason, whenever that list changes.

The plugin works at the model level, after every plugin has added its providers. It therefore sees every provider, however late its plugin loads. OpenCode's own `provider.use` policies apply earlier, so a provider a plugin adds later can escape them.

## With the EU profile

Use both:

- **The EU profile's `provider.use` policies** are OpenCode's own. They apply from the moment OpenCode starts.
- **This plugin** loads in the background a few seconds later. From then on it also covers providers that plugins add, and the region rules still to come.

Allow the same providers in both.

## Turn it off

Remove the policy file, or add `"-opencode.eu-residency"` to `plugins` in the system configuration.
