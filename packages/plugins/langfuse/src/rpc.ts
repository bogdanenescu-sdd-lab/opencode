// The contract between the Langfuse plugin and the screens that show it: the terminal UI and the desktop app. It
// imports nothing but `effect` and OpenCode's portable RPC helper, so any bundle can load it.

import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

const Tokens = Schema.Struct({
  input: Schema.Number,
  output: Schema.Number,
  reasoning: Schema.Number,
  cacheRead: Schema.Number,
  cacheWrite: Schema.Number,
})

/** One turn of a session: a run from its start to the moment the session went idle. */
export const TurnRow = Schema.Struct({
  traceId: Schema.String,
  startedAt: Schema.Number,
  /** Absent while the turn is running. */
  endedAt: Schema.optionalKey(Schema.Number),
  outcome: Schema.Literals(["running", "succeeded", "failed", "interrupted"]),
  /** Milliseconds from start to end, or to now while running. */
  durationMs: Schema.Number,
  agent: Schema.optionalKey(Schema.String),
  models: Schema.Array(Schema.String),
  steps: Schema.Number,
  toolCalls: Schema.Number,
  /** Failed model calls, tool calls and compactions. */
  errors: Schema.Number,
  cost: Schema.Number,
  tokens: Tokens,
  /** True for a turn of a subagent that is part of another session's trace. */
  subagent: Schema.Boolean,
  /** How the turn was rated from a screen, since the plugin started. Absent when it was not. */
  rating: Schema.optionalKey(Schema.Literals(["good", "bad"])),
  /** The turn in the Langfuse UI. Absent until the connection to Langfuse is known. */
  url: Schema.optionalKey(Schema.String),
})
export type TurnRow = typeof TurnRow.Type

export const Totals = Schema.Struct({
  turns: Schema.Number,
  steps: Schema.Number,
  toolCalls: Schema.Number,
  compactions: Schema.Number,
  failedTurns: Schema.Number,
  interruptedTurns: Schema.Number,
  stepErrors: Schema.Number,
  toolErrors: Schema.Number,
  cost: Schema.Number,
  tokens: Tokens,
  /** Time spent in turns, in milliseconds. */
  durationMs: Schema.Number,
})
export type Totals = typeof Totals.Type

export const Summary = Schema.Struct({
  sessionID: Schema.String,
  running: Schema.Boolean,
  totals: Totals,
  /** Average milliseconds from sending a request to the first output token, over model calls that reported one. */
  averageFirstTokenMs: Schema.optionalKey(Schema.Number),
  /** Average milliseconds a model call took to answer. */
  averageStepMs: Schema.optionalKey(Schema.Number),
  /** The most recent turns, newest first. */
  turns: Schema.Array(TurnRow),
  /** All the traces of this session in the Langfuse UI. Absent until the connection to Langfuse is known. */
  url: Schema.optionalKey(Schema.String),
  /**
   * Where the figures come from. `live` (also when absent): counted by the plugin as the turns ran, from when it
   * started, so a session that ran before then is only partly counted. `history`: read back from Langfuse for a
   * session the plugin has not seen run, so it covers what Langfuse holds and is not live.
   */
  source: Schema.optionalKey(Schema.Literals(["live", "history"])),
  /** When the figures start: the plugin's start for live figures, the oldest turn's start for history. */
  since: Schema.Number,
})
export type Summary = typeof Summary.Type

export const Status = Schema.Struct({
  state: Schema.Literals(["disabled", "connecting", "connected", "unreachable", "unauthorized", "unexpected"]),
  /** What is wrong, or why the plugin is off. */
  message: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.String),
  projectId: Schema.optionalKey(Schema.String),
  projectName: Schema.optionalKey(Schema.String),
  host: Schema.String,
  environment: Schema.String,
  captureContent: Schema.Boolean,
  delivery: Schema.Struct({
    queuedSpans: Schema.Number,
    sentSpans: Schema.Number,
    droppedSpans: Schema.Number,
    failedSpans: Schema.Number,
    retries: Schema.Number,
    lastError: Schema.optionalKey(Schema.String),
    lastSuccessAt: Schema.optionalKey(Schema.Number),
  }),
})
export type Status = typeof Status.Type

/**
 * What the Langfuse plugin tells the screens. `summary` reads a session's totals and its recent turns, `rate` rates a turn, `status` the
 * connection and delivery, and `changed` says a session's figures moved, so a screen can read them again.
 */
export const Definition = Rpc.define({
  id: "opencode.langfuse",
  methods: {
    summary: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      /** Null when the plugin has seen nothing of that session yet. */
      output: Schema.toStandardSchemaV1(Schema.NullOr(Summary)),
    },
    status: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Status),
    },
    rate: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({
          sessionID: Schema.String,
          /** A turn of that session, from `summary`. A turn of a subagent rates the trace it is part of. */
          traceId: Schema.String,
          rating: Schema.Literals(["good", "bad"]),
        }),
      ),
      /** `ok` when Langfuse stored it, otherwise `message` says what went wrong. Rating again replaces the rating. */
      output: Schema.toStandardSchemaV1(
        Schema.Struct({ ok: Schema.Boolean, message: Schema.optionalKey(Schema.String) }),
      ),
    },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })) },
  },
})
