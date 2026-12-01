# Session cost

Adds `/cost` to the terminal UI, which shows what the current session has used, laid out like Claude Code's `/cost`:

```
Total cost:            $0.00, no price known
Total duration (API):  2m 41s
Total duration (wall): 14m 05s
Context now:           48.2k of 217k tokens (22%)
Cache hit rate:        91%

Usage by model:
  Qwen3.8 27B Fable Coding (Q8_0)
    4.2k input, 31.2k output, 96k reasoning, 44k cache read, 0 cache write  ($0.00, no price known, 12 requests)
  Big Pickle
    1.1k input, 900 output, 0 reasoning, 12k cache read, 3.1k cache write  ($0.02, 2 requests)

Includes 2 subagent sessions.
```

It also appears in the command palette as "Session cost".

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

## How it works

`/cost` reads the session's whole history from the server when you open it, rather than what the terminal UI has in memory, so long sessions are counted in full. It never calls a model, and nothing it shows enters the conversation.

It has only a terminal UI part, so `opencode plugin list` lists it by its folder (`sdd-session-cost`) with no ID.

## Install

It is included in this fork's [releases](../../INSTALL-SDD.md).

## Turn it off

Remove its folder, `~/.config/opencode/plugins/sdd-session-cost`. A reinstall puts it back.
