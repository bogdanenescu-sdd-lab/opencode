# Checking the skills plugins with a real model

Every feature was checked end to end with `docs/spike/fake-model.ts`, a scripted stand-in that always answers the same way. A real model shows what the scripted one can't: whether it actually chooses skills from the list, follows a filled-in skill, and copes with the hooks' and tool limits' messages. This is the checklist for that run.

## 1. Serve a local model

Any OpenAI-compatible server works. With LM Studio, load a model with tool use and start its server (port 1234). Without it, llama.cpp's `llama-server` can serve a model Ollama already downloaded (Ollama keeps GGUF files as blobs):

```sh
# The model's weights: the "model" layer of its Ollama manifest.
blob=$(python3 -c "import json;d=json.load(open('$HOME/.ollama/models/manifests/registry.ollama.ai/library/qwen3.6/latest'));print([l['digest'] for l in d['layers'] if 'model' in l['mediaType']][0].replace(':','-'))")
llama-server -m ~/.ollama/models/blobs/$blob --jinja --port 47930 -c 32768
```

`--jinja` turns on the model's own chat template, which tool calls need. A model needs roughly its file size in free memory.

## 2. A project that uses it

```jsonc
{
  "plugins": [{ "package": "<repo>/packages/plugins/skills" }, { "package": "<repo>/packages/plugins/skills-pack" }],
  "providers": {
    "local": {
      "package": "@ai-sdk/openai-compatible",
      "settings": { "baseURL": "http://127.0.0.1:47930/v1" },
      // A provider like this doesn't discover its models, so the model must be named here.
      "models": { "<model id from GET /v1/models>": { "name": "Local model" } },
    },
  },
  "model": "local/<model id from GET /v1/models>",
}
```

Start OpenCode in that project (`opencode serve`, or the terminal UI), and add a skill with arguments and a shell command, such as `.opencode/skills/greet/SKILL.md`:

```markdown
---
description: Greets someone by name. Use when asked to greet someone.
arguments: [who]
---

Say hello to $who, and mention the current branch: !`git branch --show-current`
```

## 3. What to check

| Check                                 | How                                                                 | Expect                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The model picks a skill from the list | Ask "Please greet Ada"                                              | It loads `greet` with the skill tool, and the branch appears in what it says              |
| `/skill-name` with arguments          | `/greet Ada`                                                        | The transcript shows `/greet Ada` with a skill chip; the answer uses "Ada" and the branch |
| A pack skill                          | `/code-review` in a repository with uncommitted changes             | It reviews `git diff`, reports findings with `path:line`                                  |
| A subagent skill                      | A skill with `context: fork`, then `/<it> <task>`                   | A subagent runs; its answer arrives as a background result                                |
| Tool limits                           | A skill with `disallowed-tools: Bash`, then ask for a shell command | The model is told the skill doesn't allow it                                              |
| Hooks                                 | A skill with a `PreToolUse` hook that exits 2 for `Bash`            | The model reports the hook's reason instead of running the command                        |
| Effort                                | A skill with `effort: high` on a model with a `high` variant        | The request carries the variant's settings (check the server's request log)               |
| The report                            | `/skill-doctor` in the terminal UI                                  | Every skill, problems marked, sizes plausible                                             |

`docs/e2e/turns.ts` sends the same prompts without the terminal UI: `OPENCODE_MODEL=local/<id> OPENCODE_URL=... bun docs/e2e/turns.ts "Please greet Ada" "/greet Ada"`.
