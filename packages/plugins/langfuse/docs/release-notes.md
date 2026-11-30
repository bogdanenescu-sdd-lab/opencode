# Langfuse plugin: release notes

## Langfuse observability (experimental)

An opt-in plugin that sends each OpenCode turn to a self-hosted Langfuse v4 and shows the figures in the terminal and the desktop app. Nothing changes for anyone who does not install it.

**What you get**

- One trace per turn: the turn, each model call (model, tokens, cost, time to first token), each tool call, compactions, subagents under the tool call that started them, and automation runs marked as such. Errors and interrupted work are marked.
- Prompts, answers and tool input and output only if you turn on `captureContent`. Secrets are redacted best-effort and everything is cut to a size limit.
- Every Langfuse address is configurable: `host` and per-endpoint overrides (`traces`, `health`, `projects`, `observations`, `scores`, `traceUrl`, `sessionUrl`).
- Terminal UI: a Langfuse section in the sidebar and a `/trace` page with the session's totals and turns, links to Langfuse, and `g` / `b` to rate a turn.
- Desktop app: a Langfuse side tab with the same figures, `Good` / `Bad` and `Open` buttons, and a settings page.
- Sessions the plugin did not see run are read back from Langfuse and labelled as history.
- Turn ratings are stored in Langfuse as a `user-feedback` score.
- A background exporter that never blocks a turn, keeps about 100 turns while Langfuse is down, retries with a backoff and sends what is left on shutdown.

**Known limits**

- The web app cannot load third-party GUI plugins, so the panel is desktop only.
- Figures live in memory: after a restart the plugin counts only new turns, and older sessions come from Langfuse history. History is not merged into a session the plugin has partly seen.
- Ratings shown on screen are those made since the plugin started; Langfuse v4 does not let the plugin read scores back.
- English only. Costs show only for models that report one.
- Killing the process, as opposed to stopping it, loses spans still queued.

**Not verified**

- The desktop panel was tested against the built bundle, the app's own bundle checker and a DOM runtime with a stand-in for the app's host; it was not launched in the real desktop app, so its look inside the app is unchecked.
- The terminal `g` / `b` keys and toasts and the `o` (open browser) key were not driven in a real terminal.
- A full-queue overflow was tested in unit tests, not against a real long outage.
- Run only against Langfuse v4.88 and a scripted local model; no real model provider.

See the [runbook](runbook.md) for set-up, checks, troubleshooting, measured overhead and outage behaviour.
