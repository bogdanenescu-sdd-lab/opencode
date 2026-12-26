# Local discovery

Lists the models an OpenAI-compatible server has loaded, with the context window it actually holds, so OpenCode works with whatever model the server runs without a per-model block in your config.

It reads the server's `/v1/models` and, where the server has one, llama.cpp's `/props`. For each loaded model it sets:

- **Context**, from the first figure the server reports. In order:
  - `/props` `n_ctx` (llama.cpp and Unsloth Studio: what each request slot holds).
  - `context_length` (Unsloth Studio, LM Studio).
  - `loaded_context_length`.
  - `max_model_len` (vLLM).
  - `context_window`.
  - `max_context_length`.
  - `meta.n_ctx_train` (llama.cpp's training size).
- **Output**, the whole context window. Prompt and reply share the window, and OpenCode fits each request's output limit to the room the prompt leaves. A long reasoning reply can therefore finish instead of stopping with "Response still truncated after two output token limit continuations".
- **Input**, lowered so compaction starts with 30% of the window free instead of OpenCode's 15%; see [Compaction](#compaction). Replies still get the whole window.
- **Images**, accepted only when `/props` says the model takes them.
- **Tools**, assumed, because servers do not report tool support and an agent without tools can do nothing.
- **Name**, the server's display name when it reports one, with its quantization added when it reports one, such as `Model (Q8_0)`; otherwise the model ID.

The server is asked again every 30 seconds, and each request gives up after 15 seconds. Loading another model makes it appear without restarting OpenCode, and a model the server stops running disappears. A server that stops answering keeps its last models, and the outage is logged once.

| Server                     | Context found                                   |
| -------------------------- | ----------------------------------------------- |
| Unsloth Studio             | Yes, the loaded context (`/props`)              |
| llama.cpp `llama-server`   | Yes, the slot context (`/props`)                |
| vLLM                       | Yes, `max_model_len`                            |
| LM Studio (`/v1` endpoint) | No; OpenCode's built-in LM Studio provider does |
| Ollama (`/v1` endpoint)    | No; OpenCode's built-in Ollama provider does    |

When the server does not report a context, OpenCode's default of 200,000 tokens applies. Set the real one in config, as shown at the end of this page.

## Install

It is included in this fork's [releases](../../../INSTALL-SDD.md). Until a server is set, it only adds Unsloth Studio to `/connect`.

## Point it at a server

### Unsloth Studio with `/connect`

Run `/connect` and choose **Unsloth Studio**. OpenCode asks for:

1. **API endpoint**: the server's OpenAI-compatible address, such as `http://<host>:8888/v1`.
2. **API key**: the key Unsloth Studio shows for its API.

The models the server has loaded appear under Unsloth Studio within a few seconds, as `unsloth/<model ID>`. Nothing needs a restart, and no environment variable or config is needed.

Each connection is one installation, with its own address and key, so connect again for another machine. `/connect` → Unsloth Studio lists the connections. Choose which one to use, add another, or remove one. Only the active installation's models are listed. Switching lists the other installation's models as soon as it answers.

To change an installation's address, add a connection with the new address, then remove the old one. The key and address are kept in OpenCode's credential store, not in a config file.

A connection takes precedence over an `unsloth` provider set in the plugin options (below); that provider's `name` and `includeUnloaded` still apply.

### With environment variables

These are read by OpenCode's server process when it starts, so pass them with `--standalone`, which starts a private server from this terminal's environment. The shared background server keeps the environment it started with; run `opencode service stop` after changing variables it should see.

| Variable                              | Meaning                                                                     |
| ------------------------------------- | --------------------------------------------------------------------------- |
| `OPENCODE_DISCOVER_URL`               | The OpenAI-compatible base, such as `http://host:8888/v1`                   |
| `OPENCODE_DISCOVER_API_KEY`           | Sent as `Authorization: Bearer <key>`, if set                               |
| `OPENCODE_DISCOVER_NAME`              | The provider's name in the model list. Default `Local models`               |
| `OPENCODE_DISCOVER_PROVIDER`          | The provider ID in model references. Default `local`                        |
| `OPENCODE_DISCOVER_COMPACTION_BUFFER` | Window left free when compaction starts, `"0%"` to `"90%"`. Default `"30%"` |

```sh
OPENCODE_DISCOVER_URL=http://<host>:8888/v1 \
OPENCODE_DISCOVER_API_KEY=<key> \
OPENCODE_DISCOVER_NAME="Unsloth Studio" \
opencode --standalone
```

On Windows (PowerShell):

```powershell
$env:OPENCODE_DISCOVER_URL = "http://<host>:8888/v1"
$env:OPENCODE_DISCOVER_API_KEY = "<key>"
$env:OPENCODE_DISCOVER_NAME = "Unsloth Studio"
opencode --standalone
```

Sampling settings go in `OPENCODE_CONFIG_CONTENT`, as [Sampling settings and overrides](#sampling-settings-and-overrides) shows.

Pick a model with `/models`. Models are listed as `local/<the server's model ID>`. Discovery runs in the background, so a one-shot `opencode run -m local/...` started at the same moment as its server can fail with "Model unavailable"; start it against a server that is already running.

### With plugin options

For several servers, or a key kept in another variable, name the plugin's folder in `plugins` in `~/.config/opencode/opencode.json`:

```jsonc
{
  "plugins": [
    {
      "package": "/Users/you/.config/opencode/plugins/sdd-local-discovery", // C:/Users/you/... on Windows
      "options": {
        "providers": {
          "unsloth": {
            "name": "Unsloth Studio",
            "baseURL": "http://<host>:8888/v1",
            "apiKeyEnv": "UNSLOTH_API_KEY",
          },
          "vllm-gpu": { "baseURL": "http://<gpu-host>:8000/v1" },
        },
        "refreshSeconds": 30,
        "compactionBuffer": "30%",
      },
    },
  ],
}
```

| Option                           | Meaning                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `providers.<id>.baseURL`         | Required. The OpenAI-compatible base                                                                     |
| `providers.<id>.name`            | The provider's name in the model list. Default: the ID                                                   |
| `providers.<id>.apiKeyEnv`       | The environment variable holding the key. Keys are never options, since config files are often committed |
| `providers.<id>.includeUnloaded` | Also list models the server has but has not loaded. Default `false`                                      |
| `refreshSeconds`                 | How often each server is asked, 5 to 3600. Default `30`                                                  |
| `compactionBuffer`               | Window left free when compaction starts, `"0%"` to `"90%"`. Default `"30%"`, or the environment variable |

Invalid options turn the plugin off with a warning in the server log rather than guessing which server was meant. That includes an unknown option, a provider ID other than lowercase letters, digits, `.`, `_` and `-`, a `baseURL` that is not `http://` or `https://`, and a provider ID set both in the options and by `OPENCODE_DISCOVER_URL`.

## Sampling settings and overrides

Your config is applied after discovery, so anything set there wins. A provider-level `body` sends the same sampling settings to every model of that server:

```json
{ "providers": { "local": { "body": { "temperature": 0.6, "top_p": 0.95, "top_k": 20, "presence_penalty": 1.5 } } } }
```

A model's own block overrides one value, for instance a context the server does not report:

```json
{ "providers": { "local": { "models": { "model:8b": { "limit": { "context": 40960 } } } } } }
```

## Compaction

When a session nears the end of the context window, OpenCode summarizes its history (compaction). It compacts when 15% of the window is left by default, and the summary has only that room. A model that reasons at length before writing can run out of it, which fails with "Compaction summary reached the output token limit".

The plugin therefore starts compaction earlier for the models it finds, when 30% of the window is still free. With a 216,832-token window, that is at about 152k tokens, which leaves about 65k for the summary. Raise it to `"40%"` if a summary still runs out of room, or turn it off with `"0%"`:

```sh
OPENCODE_DISCOVER_COMPACTION_BUFFER="40%" opencode --standalone
```

Plugins cannot set OpenCode's `compaction.buffer`, so the plugin registers a smaller input limit instead, at which OpenCode's default 15% reserve starts compaction in the same place. The limit only moves compaction: each reply is still fitted to the room the whole window leaves. For the same reason, a `compaction.buffer` in your config applies on top of the plugin's. Leave it out, or set the plugin's to `"0%"`: with both at 30%, compaction would start at about 58% of the window.

Leave out any per-model `limit` block for discovered models unless the server reports no context. Config is applied after discovery, so an old block such as `{"context":32768,"output":8192}` overrides the discovered window: compaction then runs every ~20k tokens, and its summary stops at 8,192 tokens with the same error.

## Turn it off

```jsonc
{ "plugins": ["-opencode.local-discovery"] }
```
