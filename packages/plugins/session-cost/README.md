# Session cost

Adds `/cost` to the terminal UI, which shows what the current session has used, laid out like Claude Code's `/cost`:

```
Total cost:            $0.00, no price known
Total duration (API):  2m 41s
Total duration (wall): 14m 05s
Context now:           48.2k of 217k tokens (22%)
Cache hit rate:        91%

Usage by model:
  local/model-a
    4.2k input, 31.2k output, 96k reasoning, 44k cache read, 0 cache write  ($0.00, no price known, 12 requests)
  cloud/model-b
    1.1k input, 900 output, 0 reasoning, 12k cache read, 3.1k cache write  ($0.02, 2 requests)

Includes 2 subagent sessions.
```

It also appears in the command palette as "Session cost", in the Session group. Outside a session it shows a short notice instead. Each model is listed under the name OpenCode knows it by, or as `provider/model` when that name is not loaded, busiest model first. The plugin has no options.

## What the figures mean

The figures work for any model, because OpenCode stores every provider's usage the same way:

| Figure                | Meaning                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| input                 | Prompt tokens not read from the cache                                                                                                             |
| output                | The visible reply                                                                                                                                 |
| reasoning             | Thinking tokens, kept apart from the reply                                                                                                        |
| cache read            | Prompt tokens served from the provider's cache                                                                                                    |
| cache write           | Prompt tokens written to the cache for later requests                                                                                             |
| Total cost            | What OpenCode recorded. A model without a known price, such as a local one, records `$0.00`, shown as "no price known" rather than as a free bill |
| Total duration (API)  | Time spent waiting for model responses, summed over requests                                                                                      |
| Total duration (wall) | From the session's first message to its latest activity                                                                                           |
| Context now           | The prompt size of the session's latest request, against the model's context window when OpenCode knows it                                        |
| Cache hit rate        | Cache reads as a share of all prompt tokens                                                                                                       |

A figure is only as good as what the server reports. A llama.cpp-based server such as Unsloth Studio may report `0` reasoning and cache tokens even when the model thinks or reuses its prompt cache.

- **Subagent sessions** started from this one, and theirs, are added in.
- **Compactions** are counted under the model that ran them, or under "compaction" when the model wasn't recorded.

## Context now and compaction

"Context now" shows how close the session is to compaction. OpenCode compacts, summarizing the history, once less than the compaction buffer of the window is free: 15% by default, so at about 85% here. The summary has only that free room. A model that reasons at length before writing can run out of it and fail with "Compaction summary reached the output token limit". A larger buffer compacts earlier and leaves the summary more room.

For models found by the [local-discovery plugin](../local-discovery/README.md#compaction), the buffer is 30% by default, so compaction starts when "Context now" reaches about 70%. On a 216,832-token window, that is about 152k tokens, which leaves about 65k for the summary. For other models, set it in `~/.config/opencode/opencode.json`, or in `OPENCODE_CONFIG_CONTENT` when launching. It then also applies to discovered models, on top of the plugin's 30%, so leave it out if you only use those:

```json
{ "compaction": { "buffer": "30%" } }
```

If "Context now" shows a much smaller window than your server holds, for instance 32.8k, an old per-model `limit` block in your config is overriding the real window, and compaction runs far too often.

## How it works

`/cost` reads the session's whole history from the server when you open it, rather than what the terminal UI has in memory, so long sessions are counted in full. It never calls a model, and nothing it shows enters the conversation.

It has only a terminal UI part, so `opencode plugin list` lists it by its folder (`sdd-session-cost`) with no ID.

## Install

It is included in this fork's [releases](../../../INSTALL-SDD.md).

## Turn it off

Remove its folder, `~/.config/opencode/plugins/sdd-session-cost`. A reinstall puts it back.
