# Runbook: running the Langfuse plugin

For whoever installs, runs and supports the plugin. The README says what it does; this says how to check it works, what to do when it does not, and what it costs.

## Set up and check

1. Run Langfuse v4 ([Run Langfuse locally](local-langfuse.md) or your own), create a project and API keys.
2. Export `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` for the OpenCode process, add the plugin (README, Install) and set `host` if Langfuse is not on `http://localhost:3000`.
3. Start OpenCode. The log says `Connected to Langfuse <version>, project "<name>" (<id>)`.
4. Run one prompt. Within a few seconds the session's trace is in Langfuse (Traces, or Sessions), and the terminal sidebar or the desktop Langfuse tab shows its figures and links.

Quick checks without a screen: `bun docs/e2e/rpc.ts status` and `bun docs/e2e/rpc.ts summary <sessionID>` against the server (see the README's end-to-end section).

## When something is wrong

`status` (sidebar, page, settings page, or the RPC) says which of these it is:

| State          | Meaning                              | Do                                                                                                               |
| -------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `disabled`     | The plugin is off, and says why      | Set both keys, or fix the option the message names. Options are validated once; nothing falls back to a default. |
| `connecting`   | Startup check not finished           | Wait. Startup never waits for the network.                                                                       |
| `unreachable`  | No answer from the host              | Check `host` and the network. Retried every 30 s. Traces are kept meanwhile (see Outage).                        |
| `unauthorized` | Langfuse refused the keys (401/403)  | Check the keys belong to the project and the host. Not retried: fix and restart.                                 |
| `unexpected`   | Another HTTP status, for example 404 | Check `host` and `endpoints.*`, for example a reverse proxy under a sub-path. Not retried: fix and restart.      |

| Symptom                                         | Likely cause                                                                                                                                                                |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connected, but a turn is missing in Langfuse    | Langfuse takes a few seconds to ingest. A turn is sent when it ends; one still running is not in Langfuse yet. Check `queued` and `refused` in the delivery line.           |
| `refused` spans go up                           | Langfuse rejected a batch for a reason retrying cannot fix. The last error is in `status.delivery.lastError` and the log.                                                   |
| Links are missing                               | The project id is only known once connected. Links need `endpoints.traceUrl` / `sessionUrl` to match your Langfuse's UI.                                                    |
| No Langfuse tab in the web app                  | The web app cannot load third-party GUI plugins. Use the desktop app or the terminal.                                                                                       |
| Desktop tab shows old behaviour after an update | The desktop loads `gui/gui-experimental.cjs`. Rebuild with `bun run build:gui`; a test fails when it is stale.                                                              |
| A session shows `from Langfuse history`         | The plugin did not see it run (for example before a restart). Figures are read back from Langfuse, are not live, and are cached 30 s.                                       |
| Rating says Langfuse is not connected           | Ratings are refused, not queued, while the connection is down. Rate again once it is `connected`.                                                                           |
| Ratings are gone after a restart                | Screens only remember ratings made since the plugin started. Langfuse still has them (a `user-feedback` score on the trace); this Langfuse version cannot read scores back. |
| Prompts and answers are not in the traces       | Content capture is off by default. Set `captureContent: true` (see the README's Content capture for what that sends).                                                       |

## Outage behaviour (measured)

Checked on 2026-11-30 against a real OpenCode server and Langfuse v4.88 in Docker, with the Langfuse web container stopped and started:

- A turn run while Langfuse was down finished normally (352 ms for the scripted turn); the plugin never sits on the model's path.
- Its four spans stayed queued (`queued 4`), retries grew with a backoff, and `lastError` said `Cannot reach http://localhost:3000`. Nothing was dropped.
- One warning was logged when delivery failed (`Langfuse is not accepting traces ... They are kept and retried.`) and one line when it recovered (`Langfuse accepts traces again`), not one per attempt.
- After Langfuse came back the queue drained within seconds, and all four spans were in Langfuse.
- The queue holds about the last 100 turns (5000 spans). Past that the oldest turns are dropped and counted in `droppedSpans`. The queue limit is covered by tests, not by a real overflow.
- On shutdown the plugin makes one last attempt to send what is left, for up to 5 seconds. Killing the process (not stopping it) loses what is queued.
- While Langfuse is down the `connection` state can still say `connected` for up to 30 seconds, until the next check; the delivery line shows the failure at once.

## Overhead (measured)

`bun docs/e2e/bench.ts` runs the plugin's own code on synthetic turns (3 model calls and 3 tool calls each, 4 KB of text per prompt, answer and tool call, content capture on, redaction included). On the development machine (Apple silicon, Bun 1.4):

- about 0.2 ms per turn and 7 µs per event, in OpenCode's process;
- the heap grew 0.5 MB over 2000 turns, so memory does not accumulate;
- network work (batching, sending, retries) runs in a background fiber, not on the turn.

A model call takes seconds, so this is lost in the noise. These are numbers for one machine and a synthetic load, not a guarantee.

Redaction was found to take seconds, not microseconds, on some long inputs (a long run of dotted words, or of `eyJ-`) because two patterns rescanned the run from every position. Both are fixed, and `content.test.ts` now checks hostile inputs of 250,000 characters stay under 250 ms.

## Privacy checklist

- Content capture is off unless `captureContent: true`. With it off, no prompt, answer, tool input or output leaves the machine; the plugin does not even subscribe to those events.
- Keys are read from the environment only, never from options, and error messages never contain them.
- With it on, secrets are redacted best-effort (known key shapes, `Bearer`, `password=...`, URL credentials, private keys) and each piece is cut to `contentMaxChars`. A secret in a shape the patterns do not know is not caught; treat Langfuse as a store of whatever the model saw.
- Ratings send only the trace id, the rating and the environment.
- The plugin talks only to the configured Langfuse host (and the endpoints you override), plus the browser when you open a link yourself.

## Upgrading Langfuse

The plugin uses Langfuse's OTLP endpoint, the Observations API v2, the Scores API and the projects and health endpoints, all at configurable addresses. Langfuse v4 in events-only mode does not serve the older `/api/public/scores` read or v1 trace reads; the plugin only writes scores and reads observations through v2. After a Langfuse upgrade, run one prompt and the checks above. If an address changed, set it in `endpoints`; nothing else needs to change.

## Removing it

Remove the plugin from `plugins` and unset the keys. Traces already in Langfuse stay there. The plugin keeps no files of its own.
