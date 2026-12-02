# Langfuse

An opt-in OpenCode plugin that sends traces of every turn, model call and tool call to a self-hosted [Langfuse](https://langfuse.com), and shows session cost, tokens and latency in the terminal UI and the desktop app.

It is built one backlog item at a time. What works today:

| Item  | What                                                                | State |
| ----- | ------------------------------------------------------------------- | ----- |
| LF-0  | Spike: prove the integration against a real Langfuse, write the ADR | Done  |
| LF-1  | Plugin skeleton, configurable endpoints, connection check           | Done  |
| LF-2  | Trace export: turns, model calls, tools                             | Done  |
| LF-3  | Content capture (opt-in)                                            | Done  |
| LF-4  | Subagents, compaction, automations                                  | Done  |
| LF-5  | Live summary over RPC                                               | Done  |
| LF-6  | Terminal UI view                                                    | Done  |
| LF-7  | Desktop app panel                                                   | Done  |
| LF-8  | History from Langfuse                                               | Done  |
| LF-9  | Feedback scores                                                     | Done  |
| LF-10 | Hardening and release                                               | Done  |

Today the plugin checks the connection, exports a trace for every finished turn (with prompts, answers and tool input and output when you turn that on), keeps live figures per session that screens can read over RPC, and shows them in the terminal UI.

## What is sent

One Langfuse trace per turn, where a turn is one run of a session from its start until it goes idle:

| Observation | Type       | What it holds                                                                                                                                |
| ----------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `turn`      | agent      | Session ID, agent, project directory, outcome (succeeded, failed, interrupted), number of model calls and tool calls                         |
| `step N`    | generation | Model, provider, tokens (input, output, reasoning, cache read and write), cost when OpenCode reports one, time to first token, finish reason |
| tool name   | tool       | Duration and call ID, under the model call that made it                                                                                      |

Failed and interrupted work shows with level ERROR or WARNING. Work that was still running when its turn ended is marked `incomplete`.

**By default no content is sent:** no prompts, answers, tool input or output, and no error messages, which can echo them. A failure carries only its kind and HTTP status, such as `api (HTTP 429)`. Turn content capture on to send them, see below.

### Subagents, automations and compaction

- **Subagents.** A subagent runs in its own session. Its turns are nested in the parent's trace, under the `subagent` tool call that started it, so one trace shows the whole job, and they use the parent's Langfuse session. The parent's later turns, such as the one that reads the subagent's result, are separate traces in the same Langfuse session. If a subagent can't be matched to a tool call (for example, when two start at once and the first finishes before its tool call is reported), it stays a trace of its own, tagged `child-session` and carrying `parent_session_id`.
- **Automations.** Runs of an automation carry the tag `automation` and the metadata `automation_id`, `automation_name`, `automation_run` and `automation_late`, so you can filter them. Each run is its own trace, with `parent_session_id` pointing at the session that owns the automation.
- **Compaction.** Each compaction is a `compaction` generation under the turn it ran in, with the model and tokens that summarising used. Its summary is only sent with content capture.
- **Metadata on turns:** `session_id` (the OpenCode session), `parent_session_id`, `outcome`, `steps`, `tool_calls`, and `dropped` when a limit left something out.

### When OpenCode stops

A turn that is still running when OpenCode is stopped normally (for example with Ctrl+C or `SIGTERM`) is exported as interrupted: the turn is a warning, and the model call and tool call that were running are marked `incomplete`. A turn that is running when OpenCode is killed or crashes is lost, because it only exists in memory.

Not visible to plugins, so not in the traces: the model calls OpenCode makes for session titles and summaries.

## Content capture

Set `captureContent: true` to see what was asked and answered, not only the numbers:

| Observation | What is added                                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `turn`      | Input: the prompts delivered during the turn. Output: the last thing the model wrote.                                                                |
| `step N`    | Input: what was new for that model call, as chat messages (the prompt, then the results of the previous step's tools). Output: what the model wrote. |
| tool name   | Input: the call's input as JSON. Output: its result. Files are named (`[file shot.png (image/png)]`), never copied.                                  |

Error messages are added to the status message of failed work, and a compaction's summary is added to its observation. Background notices OpenCode adds to a session count as prompts. The model's reasoning is not sent.

**The system prompt is never sent**, and the plugin never reads it. With capture off, the plugin does not subscribe to the events that deliver prompts or carry answers, and tool events are read without their input and output. The one exception is the event that queues a prompt: it is read to find out which automation sent it, and the prompt's text is dropped on arrival, before anything is stored. Tests check this on OpenCode's real event schemas, so content cannot reach Langfuse by accident.

**Secrets are redacted before anything is stored**, then each piece is cut to `contentMaxChars` (default 10,000) with a note of how much was left out. Redaction covers API keys and tokens (OpenAI, Anthropic, Langfuse, GitHub, GitLab, Slack, AWS, Google, npm), JSON web tokens, `Authorization: Bearer` and `Basic` values, passwords in URLs, private key blocks, and values assigned to names such as `password`, `token`, `secret` or `api_key`. It is a safeguard, not a guarantee: a secret in a shape these patterns don't know is not caught, so only turn content capture on for a Langfuse you trust with your code. A turn keeps at most 1,000,000 characters of content; anything beyond is left out and counted in the turn's `dropped` metadata.

## Showing it in OpenCode

The plugin keeps live figures for each session and answers screens over RPC. The contract is exported as `@opencode/plugin-langfuse/rpc` (`src/rpc.ts`), imports nothing but `effect` and OpenCode's portable RPC helper, and is what the terminal view and the desktop panel are built on.

| Name      | Kind   | What it gives                                                                                                                                                                                                                                                                                                                                               |
| --------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `summary` | method | For a session ID: totals (turns, model calls, tool calls, compactions, failed and interrupted turns, errors, cost, tokens, time), average time to first token and per model call, and the latest 50 turns, newest first, each with its outcome, duration, models, steps, tool calls, errors, cost and tokens. `null` for a session the plugin has not seen. |
| `rate`    | method | `{ sessionID, traceId, rating: "good" \| "bad" }` rates a turn of that session in Langfuse. `{ ok }`, or `{ ok: false, message }` with what went wrong. Only a turn `summary` returns can be rated.                                                                                                                                                         |
| `status`  | method | The connection (`disabled`, `connecting`, `connected`, `unreachable`, `unauthorized`, `unexpected`), the Langfuse version and project, and delivery figures: queued, sent, dropped and refused spans, retries, the last error and the time of the last success.                                                                                             |
| `changed` | event  | `{ sessionID }`, sent when a session's figures moved. Bursts are coalesced to one event per session every 250 ms, so a screen can read `summary` again each time.                                                                                                                                                                                           |

- Links: once the connection says which project the keys belong to, `summary` carries `url` (all the traces of the session) and a `url` on each turn, built from `endpoints.sessionUrl` and `endpoints.traceUrl`.
- The plugin answers even when it is off, with state `disabled` and the reason, so a screen can say why instead of showing nothing.
- Figures are live: a running turn is counted as it stands, with its elapsed time. Tokens and cost of a model call arrive when the call ends, so they stay at zero while the first call is still running.
- Figures start when the plugin starts and live in memory, so a session that ran before then is only partly counted (`since` says when counting began), and they are lost when OpenCode stops. For a session the plugin has not seen run at all, see History below. The plugin remembers the latest 200 sessions and 50 turns per session; totals keep counting past the 50.
- Subagent turns are listed under the session that ran them and marked `subagent`; a parent's totals do not include its subagents'.

### Feedback

A turn can be rated good or bad from either screen (terminal: `g` and `b` on the `/trace` page; desktop: the `Good` and `Bad` buttons on a turn). The rating is stored in Langfuse as a boolean score named `user-feedback` on the turn's trace (good is 1, bad is 0), in the plugin's environment, posted to `endpoints.scores`. Each trace has one score id, so rating again replaces the rating rather than adding another. The rated turns are remembered for the life of the plugin (latest 500) and `summary` returns them as `rating`, so the screens show `rated good` or `Good ✓`.

- A running turn cannot be rated, and only a turn of the session on screen can be, so the RPC cannot score any other trace. A turn of a subagent shares its parent's trace, so rating it rates that trace.
- When Langfuse is not connected the rating is refused with a message instead of queued. After a restart the screens no longer show earlier ratings (Langfuse still has them); this Langfuse version does not let the plugin read scores back.

### History

When `summary` is asked about a session the plugin has not seen run (for example one from before OpenCode was restarted), and the connection to Langfuse is up, the plugin reads it back from Langfuse instead of answering `null`. The answer has `source: "history"` and `since` is the oldest turn's start; live answers have `source: "live"`. Both screens say so: the sidebar adds `from Langfuse history` and the page and panel say `Read back from Langfuse, not live: turns since ...`.

- It reads `endpoints.observations` (Langfuse's Observations API v2) for the session, up to 5 pages of 1000 observations, and turns them into the same figures: turns (`turn` and `subagent` observations), model calls (`step N`), compactions, tool calls, tokens, cost, errors and timing. Outcomes come from the trace's `outcome` metadata, or its level.
- Answers are kept for 30 seconds, failures too, so a screen that asks often does not hammer Langfuse. A failure reads as no history; the connection status says when Langfuse cannot be reached. Nothing is read while the connection is not up.
- A session the plugin has seen run keeps its live figures. A session that was running before a restart shows only the turns since, as before; history is not merged into it.
- Langfuse takes a few seconds to make new traces readable, and Langfuse lists the newest observations first, so a session longer than the page limit loses its oldest part.

## In the terminal

When the plugin is installed, the terminal UI shows the session's figures in two places. Nothing needs configuring.

**Sidebar.** A `Langfuse` section under the context figures:

```text
Langfuse
connected, Langfuse 4.88.0
3 turns · 6 model calls
7.5k in · 156 out
25s
20 ms to first token
▶ running 8.3s
```

It shows the connection, then what the session has used: turns and model calls, tokens, time (with the cost, only when the model has one), and the average time to the first token. While a turn runs it counts up. Errors, spans waiting, dropped or refused are called out in the colours of the terminal theme's feedback tokens (success, warning, error), and when the plugin is off it says why. It stays empty until the plugin has answered, and while the server is still loading the plugin it tries again every few seconds.

**`/trace`.** A full page for the session, opened with `/trace` or from the command palette (Langfuse trace): the connection and delivery figures, the session's totals (tokens, time, average time to first token and per model call, errors), and the latest turns, newest first, with a mark for how each ended (`✓` succeeded, `✗` failed, `⚠` interrupted, `▶` running) and its time, duration, calls, tools, tokens, cost and models. It narrows with the terminal: below about 56 columns the counts go, then the cost, then the models.

| Key                  | Does                                                     |
| -------------------- | -------------------------------------------------------- |
| `↑` `↓` (or `k` `j`) | Select a turn; its Langfuse link is shown under the list |
| `o`                  | Open the selected turn in your default browser           |
| `s`                  | Open all the traces of the session in Langfuse           |
| `g` `b`              | Rate the selected turn good or bad in Langfuse           |
| `y`                  | Copy the selected turn's link                            |
| `Esc`                | Back to the session                                      |

Links need the connection to Langfuse to have said which project the keys belong to. If no browser can be started, the link is copied instead. The browser is started with the address as an argument (`open`, `xdg-open` or `start`), never through a shell, and only for `http` and `https` addresses.

The figures are the same ones `summary` returns, so the sidebar and the page always agree, and both follow the session you have open.

You can call the RPC by hand: `bun docs/e2e/rpc.ts status` or `bun docs/e2e/rpc.ts summary <sessionID>` (and `rate <sessionID> <traceId> good|bad`) against a running server (see the end-to-end section below).

## In the desktop app

The desktop app loads the plugin's `./gui-experimental` bundle. Nothing needs configuring. (The web app cannot load third-party GUI plugins, so it has no panel.)

- **Langfuse tab.** A pinned tab in the side panel with the same figures as the terminal view: the connection, delivery, the session's totals and the latest turns, newest first, each with a mark for how it ended, `Good` and `Bad` buttons to rate it (the chosen one shows a tick) and an `Open` button that opens the trace in Langfuse. `Open session in Langfuse` opens all the traces of the session. It follows the session you have open and updates when the plugin reports a change.
- **Settings page.** `Langfuse` shows the connection, the project, the environment, whether content is captured and the delivery figures, with a button to open Langfuse.

It reads the same RPC as the terminal, through the session's own server, so a session on another machine shows that machine's plugin. The colours come from the app's design tokens. The text is English only.

The bundle is built from `src/gui.tsx` with the app's own Vite preset and is committed (`gui/gui-experimental.cjs`), because the app loads it as is. After changing anything under `src/features/desktop-panel/` or `src/shared/presentation/`, run `bun run build:gui` and commit the result; a test fails if the committed file differs from a fresh build.

The panel is tested by running the committed bundle through the app's own bundle checker and rendering the panel with Solid's DOM runtime against the plugin's real handlers. The app's host (its buttons, layout and styling) is stood in for, so how it looks inside the real desktop app has not been checked.

## Delivery

Traces are sent in batches every 2 seconds. Your sessions never wait for Langfuse:

- While Langfuse is unreachable or answers with a server error or HTTP 429, traces stay queued and are retried with a growing delay, up to one minute. The queue holds about 5,000 spans (roughly a hundred turns); beyond that the oldest turns are dropped.
- A refusal that retrying can't fix (for example HTTP 400 or 401) drops that batch and logs it once.
- When OpenCode stops, the plugin makes one last attempt, for up to 5 seconds, to send what is queued.
- Turns that were running when OpenCode stopped normally are exported as interrupted. Turns lost to a crash or a kill are not exported.

## Deleted sessions

Deleting an OpenCode session deletes its traces in Langfuse, with their observations and scores, for erasure under GDPR Article 17. This covers every way a session goes: deleting it in OpenCode, [`/gdpr-erase`](../data-protection/README.md#export-and-erasure-on-request), and the data-protection plugin's [retention period](../data-protection/README.md#session-retention).

- **Queued turns:** turns of the session still waiting to be sent are dropped, and so are any that finish after the deletion.
- **Traces already sent:** the plugin asks Langfuse which traces hold the session's observations and deletes them, within about a minute.
- **Late arrivals:** Langfuse takes in traces in the background, so a turn sent just before the deletion can appear a little later. The plugin checks again every minute until Langfuse has listed none for ten minutes in a row. The log then says `erased the traces of deleted session <id>`.
- **Langfuse unreachable:** the erasure is kept in the plugin's storage and retried, across restarts. After 30 days it is given up, with an error naming the sessions.
- **Subagents:** a subagent session deleted with its parent goes with the parent's traces. Deleted on its own, its turns nested in the parent's trace stay there: Langfuse deletes whole traces, not single observations.
- **Turning it off:** set `eraseWithSession: false`, for example to keep cost history after sessions are cleaned up.

The API keys need permission to delete traces. Langfuse's project keys have it.

## Data residency

Langfuse Cloud keeps data in the region its address names. When `host` is a Langfuse Cloud region outside the EU (`us.cloud.langfuse.com`, `jp.cloud.langfuse.com` or `hipaa.cloud.langfuse.com`), the server log warns at startup and says whether prompts and answers are among what is stored there. `https://cloud.langfuse.com` is the EU region. A self-hosted Langfuse is wherever you run it, so no warning is given.

## Install

This fork's release includes it: [`install-sdd.sh` or `install-sdd.ps1`](../../../INSTALL-SDD.md) puts it in `~/.config/opencode/plugins/sdd-langfuse`, which OpenCode loads on its own. To give it options there, see [Configuring the plugins](../../../INSTALL-SDD.md#configuring-the-plugins).

Without the release, add it from Git:

```sh
opencode plugin add 'git+https://github.com/bogdanenescu-sdd-lab/opencode.git#sdd-release::path:packages/plugins/langfuse'
```

For local development, add the directory to `plugins` in the project's `opencode.jsonc`, with options if you need them:

```jsonc
{
  "plugins": [
    {
      "package": "./packages/plugins/langfuse",
      "options": { "host": "http://localhost:3000" },
    },
  ],
}
```

## Credentials

The API keys come only from environment variables, never from the config file, which is often committed:

| Variable              | Meaning                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| `LANGFUSE_PUBLIC_KEY` | Project public key (`pk-lf-...`)                                                      |
| `LANGFUSE_SECRET_KEY` | Project secret key (`sk-lf-...`)                                                      |
| `LANGFUSE_HOST`       | Base URL of Langfuse. The `host` option wins over it. Default `http://localhost:3000` |

Without both keys the plugin does nothing and logs one line saying so.

## Options

Every Langfuse address is configurable, so the plugin works behind a reverse proxy, under a sub-path, or with an API on another host than the web UI.

| Option                   | Default                                       | Meaning                                                                                                           |
| ------------------------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `host`                   | `$LANGFUSE_HOST` or `http://localhost:3000`   | Base URL. May include a sub-path such as `https://example.com/langfuse`.                                          |
| `endpoints.traces`       | `/api/public/otel/v1/traces`                  | Where traces are sent (OTLP over HTTP).                                                                           |
| `endpoints.health`       | `/api/public/health`                          | Version check, needs no credentials.                                                                              |
| `endpoints.projects`     | `/api/public/projects`                        | Used to validate the keys and find the project ID.                                                                |
| `endpoints.observations` | `/api/public/v2/observations`                 | Where a session's past turns are read back from (see History).                                                    |
| `endpoints.deleteTraces` | `/api/public/traces`                          | Where the traces of a deleted session are deleted (see Deleted sessions).                                         |
| `endpoints.traceUrl`     | `{host}/project/{projectId}/traces/{traceId}` | Link template for opening a trace in the Langfuse UI. Must contain `{traceId}`.                                   |
| `environment`            | `opencode`                                    | Langfuse environment name: lowercase letters, digits, `-` or `_`, at most 40 characters, not starting `langfuse`. |
| `captureContent`         | `false`                                       | Reserved for LF-3: send prompts, answers and tool input and output.                                               |
| `eraseWithSession`       | `true`                                        | Delete a session's traces in Langfuse when the session is deleted in OpenCode.                                    |

A value for an endpoint is either a path starting with `/`, joined to `host`, or a full `http://` or `https://` URL that replaces the address entirely:

```jsonc
{
  "host": "https://example.com/langfuse",
  "endpoints": {
    "traces": "/otlp/v1/traces", // https://example.com/langfuse/otlp/v1/traces
    "health": "https://status.example.com/langfuse", // another host
  },
}
```

Invalid options turn the plugin off with a message naming every problem, instead of falling back to defaults, so traces never go to an address nobody chose. Unknown option names count as invalid, which catches typos.

## What you see in the log

| Situation                       | Log line                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------- |
| Connected                       | `Connected to Langfuse 4.88.0, project "OpenCode" (<project id>)`             |
| Langfuse not answering          | Warning; checked again every 30 seconds until it answers                      |
| Keys refused (HTTP 401 or 403)  | Warning to check `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY`; not retried |
| Wrong address (for example 404) | Warning to check the host and endpoints; not retried                          |
| Invalid options                 | `Langfuse plugin is off.` followed by what is wrong                           |
| Host outside the EU             | Warning naming the Langfuse Cloud region and what is stored there             |
| A deleted session's traces gone | `erased the traces of deleted session <id>`                                   |
| Erasure not possible yet        | Warning; retried every minute, given up after 30 days with an error           |

Startup never waits for the network, and error messages never contain the keys.

## Documents

- [ADR 0001: send traces with the plugin's own OTLP exporter](docs/adr/0001-own-otlp-exporter.md)
- [Runbook](docs/runbook.md): set up and check, troubleshooting, outage behaviour and overhead, privacy checklist
- [Release notes](docs/release-notes.md)
- [Run Langfuse locally](docs/local-langfuse.md)
- [`docs/spike/send-test-trace.ts`](docs/spike/send-test-trace.ts): sends a hand-made trace and checks how Langfuse maps it

## Layout

```text
index.ts                            entry point: reads settings, starts the connection check and the trace export
src/shared/settings.ts              options, environment, endpoint resolution, trace links
src/shared/langfuse-api.ts          port and HTTP adapter for the Langfuse API
src/shared/status.ts                connection status shared by the features
src/rpc.ts                          the RPC contract screens use (exported as ./rpc)
src/features/connection/            domain (status text, retry rule), use case (check, monitor)
tui.tsx                             entry point of the terminal view (exported as ./tui)
src/shared/presentation/            format (numbers, durations, status text), state (live figures behind a ports
                                    interface), used by both views
src/features/terminal-view/         rows (the list's columns), sidebar and page (the views), palette, adapters
                                    (OpenCode's client, the browser), plugin (registration)
gui/gui-experimental.cjs            the built desktop bundle (exported as ./gui-experimental), committed
src/gui.tsx, vite.config.ts         entry and build of the desktop bundle
src/features/desktop-panel/         model (what the panel shows), view, styles, adapters (the session's server),
                                    plugin (tab and settings page)
src/features/summary/               domain (per-session figures), handlers (the RPC answers), publisher (coalesced
                                    change events), use case (feeds figures from the event stream)
src/shared/turns.ts                 the turn model and tracker: events in, finished turns out, subagent links,
                                    automation marks
src/features/trace-export/          content (redaction, limits),
                                    otlp (span mapping),
                                    events (OpenCode events to domain events, the content gate), exporter (queue,
                                    batches, retry, flush), adapters (HTTP sink, ids)
```

## Development

```sh
bun test
bun typecheck
bun run build:gui   # rebuild the desktop bundle
```

The API adapter and the HTTP sink are tested against a real local HTTP server standing in for Langfuse, and the event mapping against OpenCode's own event schemas.

The terminal view is tested two ways: its pure parts and its views (rendered at fixed sizes, wide and narrow, checking the text and the colour of each line) with `bun test`, and the real TUI against a running server, driven through a pseudo-terminal.

`bun docs/e2e/bench.ts` measures what the plugin adds per turn (see the [runbook](docs/runbook.md)).

### Try a real turn without a real model

With Langfuse running ([Run Langfuse locally](docs/local-langfuse.md)), `docs/e2e/fake-lmstudio.ts` stands in for LM Studio, which OpenCode discovers as a local provider, and streams a scripted turn with one tool call. `docs/e2e/run-turn.ts` sends a prompt to a running OpenCode server and waits for the turn to finish:

```sh
bun docs/e2e/fake-lmstudio.ts 47900 &
# In a project whose opencode.jsonc loads this plugin and sets
#   "provider": { "lmstudio": { "options": { "baseURL": "http://127.0.0.1:47900/v1" } } }
# with LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY set, start: opencode serve --port 47831
OPENCODE_URL=http://127.0.0.1:47831 bun docs/e2e/run-turn.ts "Read README.md"
```

Then open the printed session in Langfuse, or read it back with `GET /api/public/v2/observations?sessionId=<id>`.
