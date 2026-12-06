# HX-0 spike: findings

Date: 2026-12-05. This spike adds no product code. Setup:
- OpenCode `2.4.4+sdd.1.6.0`, installed from the GitHub release into a throwaway HOME together with the 12 bundled
  plugins.
- The Qwen model `mradermacher/Qwen3.8-27B-Fable-5-Coding-Distilled-GGUF` on the local model server.
- Every provider denied except `local`, and web search denied.
- gen-harness 1.14.2 on Python 3.9, unchanged.

## Results

| Question | Result |
|---|---|
| (a) Does gen-harness build through OpenCode? | **Yes**, with one fix (finding 1). `harness preflight` with `smoke_test: true` passed. A two-task `python-unittest` backlog was built for real: both tasks passed every gate on the first attempt in 94 s in total, each became a commit with its evidence and ledger records, `harness validate` reported the ledger intact, and `harness status --cost` showed the token use (20,442 input, 2,104 output, 116,703 cache read). |
| (b) Does a non-interactive `opencode run` work with only the worker loaded? | **Yes.** `opencode run --standalone --archived --format json --auto` wrote the requested file in 14 s. The 12 bundled plugins, the compliance plugins among them, did not block or prompt. |
| (b) Does the event format match the adapter? | **Yes.** `step_start`, `text`, `tool_use` and `step_finish` with `tokens.input/output/reasoning/cache.read/cache.write`, the fields `opencode.py` reads. |
| (c) Is Bun's YAML parser a drop-in for PyYAML? | **For the engine's own files, yes:** `engine.yaml`, all three profiles, the backlog template and every rule file's front matter parse identically (15 of 18 files). **Not for YAML 1.1 spellings** (finding 3). |
| (d) How does a plugin command show output to a person? | With `ctx.session.synthetic({ sessionID, text, description })`, as the `/skill` command does. The terminal UI shows only the one-line `description`, so long output (the backlog, costs) belongs in the TUI panel (HX-14), and a command replies with a one-line summary. |
| (e) Can the dashboard keep its accounts file? | **Yes.** A password hashed by gen-harness (PBKDF2-HMAC-SHA256, 240,000 rounds, 16-byte salt) verifies with Bun's `node:crypto`, and a wrong password is refused. |

## Findings that change the plan

1. **`opencode run` has no `--dir` flag.** gen-harness's `opencode` adapter passes `--dir <checkout>`, so it fails on
   its first real call. It already starts the CLI inside the checkout, so the flag isn't needed. The spike used a
   wrapper that drops it. **HX-8:** the port doesn't pass `--dir`.
2. **Every attempt must use `--standalone`.** Without it, `opencode` connects to the user's background service, or
   starts one on the default port. In the spike, an `opencode models` call from the throwaway HOME tried to start
   one on port 51138, which the user's real service holds; it failed without touching it. Later, after the port was
   changed, a background service for the throwaway HOME kept running until it was stopped by hand. **HX-8:** the
   worker always passes `--standalone --archived`. **HX-7:** the containment check also verifies that no
   `opencode serve` process is left behind by an attempt.
3. **YAML 1.1 versus 1.2.** PyYAML reads `on`, `off`, `yes` and `no` as booleans; `Bun.YAML` reads them as text.
   A project setting written `enabled: yes` would change meaning in the port. **HX-2:** the configuration loader
   refuses these spellings in harness files and names the line, so a value can't change meaning silently. Gates that
   read other tools' files (GitHub workflows use `on:`) read them as YAML 1.2, which is what those tools mean.
4. **GitLab `!reference` tags.** PyYAML fails on a `.gitlab-ci.yml` that uses them; `Bun.YAML` reads them. **HX-6:**
   the GitLab CI gate gets test samples with `!reference`, and EV-B lists this as an intended difference.
5. **Changing HOME also hides Python's user packages.** Running the Python engine under a throwaway HOME needed
   `PYTHONPATH` pointing to PyYAML. **EV-0:** the baseline job installs PyYAML in its own environment and doesn't
   depend on the user's.
6. **The model works through the sandbox warning.** gen-harness warns that the model runs on the machine with the
   user's rights unless `sandbox.preset` is set. **EV-2** runs with a sandbox preset; the spike did not.

## How to repeat it

The spike's scripts and project are in the session scratch folder, not in the repository. Steps:
1. Install the release into a throwaway HOME with `install-sdd.sh`.
2. In that HOME, set `opencode service set port <free port>`.
3. Write `~/.config/opencode/opencode.json` with the `local` provider, `"model"` and the deny-all `policies`. The key
   comes from an environment variable (`"apiKey": "{env:UNSLOTH_API_KEY}"`), never from the file.
4. Create a project with gen-harness's own test helper (`scaffold.init_project` with the `python-unittest` profile),
   setting `model.adapter: opencode`, `adapters.opencode.extra_args: [--standalone, --archived]` and
   `env_pass: [UNSLOTH_API_KEY]`.
5. Run `harness preflight`, then `harness run`.
