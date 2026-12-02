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

### Self-hosted and OpenAI-compatible servers

For servers an organisation runs or rents: local servers, self-hosted gateways, and sovereign clouds reached over an OpenAI-compatible API.

```jsonc
"local": { "rule": "host", "private": true },
"gateway": { "rule": "host", "hosts": ["llm.example.eu", "*.gpu.example.eu", "10.20.0.0/16"] },
```

- **The provider's endpoint (`baseURL`) must be an approved address.** A provider without one is hidden.
- **`hosts`** lists the approved addresses:
  - exact names: `llm.example.eu`;
  - names under a domain: `*.gpu.example.eu` matches `a.gpu.example.eu`, but not `gpu.example.eu` itself;
  - IP addresses;
  - IPv4 ranges: `10.20.0.0/16`.
- **`private: true`** also accepts:
  - `localhost`;
  - addresses that only reach your own network: loopback, `10.0.0.0/8`, `172.16.0.0/12` and `192.168.0.0/16`;
  - the `100.64.0.0/10` range that VPNs such as Tailscale use;
  - unique-local IPv6 (`fc00::/7`).

  A name is never resolved, since what it resolves to can change. A server reached by name goes in `hosts`.

The policy this fork ships uses `private: true` for `local`, `ollama`, `lmstudio` and `vllm`. One of them pointed at a public address is then hidden until that address is listed.

### Amazon Bedrock

```jsonc
"amazon-bedrock": { "rule": "amazon-bedrock", "evidence": "https://legal.example.com/dpa/aws" }
```

- **The region requests go to must be approved.** That is the region of a custom or VPC endpoint (`baseURL` or `endpoint`), or else `AWS_REGION` / `AWS_DEFAULT_REGION`. Without either, OpenCode uses `us-east-1`, and every Bedrock model is hidden.
- **Approved regions by default** are those of EU member states: `eu-central-1` (Frankfurt), `eu-west-1` (Ireland), `eu-west-3` (Paris), `eu-north-1` (Stockholm), `eu-south-1` (Milan) and `eu-south-2` (Spain). London (`eu-west-2`) and Zurich (`eu-central-2`) are in Europe but outside the EU. List `regions` to accept them, or any other set:

  ```jsonc
  "amazon-bedrock": { "rule": "amazon-bedrock", "regions": ["eu-central-1", "eu-west-2"] }
  ```

- **Models must stay in those regions.** Regional model IDs and `eu.` cross-region inference profiles are offered. `global.`, `us.`, `us-gov.`, `apac.`, `jp.`, `au.` and `ca.` profiles may process elsewhere and are hidden. An application inference profile (`arn:aws:bedrock:<region>:…`) is offered only when its region is approved.

AWS decides which regions an `eu.` profile routes between. Check that list against your approved regions in the AWS documentation.

### Google Vertex AI

```jsonc
"google-vertex": { "rule": "google-vertex", "evidence": "https://legal.example.com/dpa/google-cloud" }
```

- **The location requests go to must be approved.** That is the location of a custom endpoint (`baseURL`), or else `GOOGLE_VERTEX_LOCATION`, `GOOGLE_CLOUD_LOCATION` or `VERTEX_LOCATION`. Without either, OpenCode uses `global`, which may process anywhere, and every Vertex model is hidden.
- **Approved locations by default** are:
  - the `eu` multi-region;
  - the locations in EU member states: `europe-west1` (Belgium), `europe-west3` (Frankfurt), `europe-west4` (Netherlands), `europe-west8` (Milan), `europe-west9` (Paris), `europe-west10` (Berlin), `europe-west12` (Turin), `europe-north1` (Finland), `europe-north2` (Stockholm), `europe-central2` (Warsaw) and `europe-southwest1` (Madrid).

  London (`europe-west2`) and Zurich (`europe-west6`) are outside the EU. List `locations` to accept them, or any other set.

- **Location covers every model.** Vertex AI serves every model of the provider from the location requests go to, so the location decides for all of them.

Partner models served through their own Vertex provider entry need their own line in the policy.

### Azure OpenAI and Microsoft Foundry

```jsonc
"azure": { "rule": "azure", "evidence": "https://legal.example.com/dpa/microsoft" }
```

The plugin asks Azure Resource Manager where the provider's resource is and how each model is deployed:

- **Finding the resource.** The resource is the custom subdomain of the endpoint (`<name>.openai.azure.com`, `<name>.services.ai.azure.com` or `<name>.cognitiveservices.azure.com`), or else the `resourceName` setting (`AZURE_RESOURCE_NAME`).
- **Reading it.** Resource Graph finds the resource in any subscription the signed-in identity can read, and its deployments list each one's type.
- **Signing in.** The plugin uses the Entra ID sign-in described in [Azure sign-in without keys](#azure-sign-in-without-keys): the Azure CLI (`az login`) by default, or a managed or workload identity. It needs read access to the resource, such as the Reader role.
- **When to check.** It checks at start-up and every 10 minutes.

What it allows:

- **The resource must be in an approved region.** By default those are the Azure regions in EU member states: `northeurope`, `westeurope`, `swedencentral`, `swedensouth`, `germanywestcentral`, `germanynorth`, `francecentral`, `francesouth`, `italynorth`, `polandcentral` and `spaincentral`. UK, Swiss and Norwegian regions are outside the EU; list `locations` to accept them, or any other set.
- **Each model's deployment must be of an approved type.** By default those are `Standard`, `ProvisionedManaged`, `DataZoneStandard`, `DataZoneProvisionedManaged` and `DataZoneBatch`.
  - Global types (`GlobalStandard`, `GlobalProvisionedManaged`, `GlobalBatch`) may process in any Azure region.
  - Developer deployments have no residency commitment.

  Both are hidden. List `deploymentTypes` to choose another set.

- **A model with no deployment of its name is hidden.**
- **Fail closed.** Until the deployments have been checked, or when they can't be, every Azure model is hidden and the server log says why: `az` not installed, not signed in, no access, or the resource not found.

Microsoft processes a Data Zone deployment in an EU region within its EU Data Boundary, which can include Norway and Switzerland. Check Microsoft's current terms when you approve it.

To try a policy before deploying the system copy, name it in `OPENCODE_EU_RESIDENCY_POLICY`:

```sh
OPENCODE_EU_RESIDENCY_POLICY=./eu-residency.jsonc opencode --standalone
```

## What it does

- **A provider the policy does not name has its models hidden.** That includes providers a plugin adds, such as the local servers the local-discovery plugin finds. Without models a provider can't be picked.
- **An invalid policy hides every model,** and the server log says why: unreadable JSON, a misspelt key, or an unknown rule. A typo never quietly allows everything.
- **The server log names each provider and model it hides**, with the reason, whenever that list changes.
- **Models defined in OpenCode's own config can't be hidden by any plugin.** OpenCode applies them after every plugin, so they reappear even for a provider the plugin removed. The server log then reports an error naming each one, with the reason it should be hidden. Keep provider and model definitions out of users' config. The EU profile's `provider.use` policies do remove them for providers the profile denies.

The plugin works at the model level, after every plugin has added its providers. It therefore sees every provider, however late its plugin loads. OpenCode's own `provider.use` policies apply earlier, so a provider a plugin adds later can escape them.

## Azure sign-in without keys

The plugin signs in to Entra ID for its own Azure Resource Manager reads. With `OPENCODE_AZURE_IDENTITY` set, it also signs the Azure provider's model requests, so no API key is stored anywhere. This works whether or not a residency policy is installed.

| Source                       | Used when                                                                                                                                           | Needs                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Workload identity            | `AZURE_FEDERATED_TOKEN_FILE`, `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` are set, as on AKS with workload identity or in CI with federated credentials | `AZURE_AUTHORITY_HOST` for a sovereign cloud   |
| App Service managed identity | `IDENTITY_ENDPOINT` and `IDENTITY_HEADER` are set, as on App Service, Functions and Container Apps                                                  | `AZURE_CLIENT_ID` for a user-assigned identity |
| VM or AKS managed identity   | `OPENCODE_AZURE_IDENTITY=managed` without the App Service variables; the instance metadata service is never probed otherwise                        | `AZURE_CLIENT_ID` for a user-assigned identity |
| Azure CLI                    | none of the above, or `OPENCODE_AZURE_IDENTITY=cli`                                                                                                 | `az login`                                     |

`OPENCODE_AZURE_IDENTITY` is `auto` (the default), `workload`, `managed` or `cli`. Set it to `workload` or `managed` to sign model requests:

- **Model requests:** the plugin replaces any `api-key` header with `Authorization: Bearer <token>`. The scope is `https://ai.azure.com/.default` for Foundry project endpoints and `https://cognitiveservices.azure.com/.default` for the rest. WebSocket connections get the same header.
- **No API key needed:** the plugin enables the Azure provider itself, so `AZURE_API_KEY` can be left unset. Set `AZURE_RESOURCE_NAME`, or the endpoint as `baseURL`.
- **Tokens:** they stay in memory and are renewed five minutes before they expire; nothing is written to disk.
- **The identity's access:** it needs the Cognitive Services OpenAI User role, or the Azure AI User role for Foundry, on the resource, plus Reader for the residency checks.

With `cli`, or without the variable, model requests keep the sign-in chosen in OpenCode, an API key or its own Azure CLI sign-in.

Certificate-based service principals are not supported. Use a workload identity with federated credentials instead.

## Where requests went

While a policy is in force, the plugin records where each model request actually went. That is evidence of where data was sent, for the record of processing.

- **What a day's record holds:** one row per provider, model and destination host, with a request count and the times of the first and latest request. No prompt, answer or file content is kept.
- **Where it's stored:** in OpenCode's database, under the plugin's own storage (`egress/<day>`, in UTC).
- **How long:** about six months, 180 days, then deleted.
- **A request to a model the policy hides,** which is only possible for a model defined in OpenCode's own config, is marked with the reason in its row. The server log reports an error naming the model and the host.

The `/compliance` report shows these records.

## With the EU profile

Use both:

- **The EU profile's `provider.use` policies** are OpenCode's own. They apply from the moment OpenCode starts.
- **This plugin** loads in the background a few seconds later. From then on it also covers providers that plugins add, and it checks regions, locations and deployments.

Each covers a gap in the other. The profile's policies also remove models defined in a user's own config, which no plugin can. This plugin covers providers that plugins add after the profile's policies have run, and single models within an approved provider.

Allow the same providers in both.

## Turn it off

Remove the policy file, or add `"-opencode.eu-residency"` to `plugins` in the system configuration.
