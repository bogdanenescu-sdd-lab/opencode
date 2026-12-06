// The contract between the project plugin's server part and its panel in the terminal UI (HX-14). It imports nothing
// but `effect` and OpenCode's portable RPC helper, so the terminal UI can load it.

import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

/** Token use and cost, summed the way `sdd-harness status --cost` sums its `total` row. */
export const Usage = Schema.Struct({
  attempts: Schema.Number,
  input_tokens: Schema.Number,
  output_tokens: Schema.Number,
  cache_write_tokens: Schema.Number,
  cache_read_tokens: Schema.Number,
  cost_usd: Schema.Number,
  /** `cost_usd` to the cent, as `status --cost` writes it (it rounds half to even). */
  cost_text: Schema.String,
})
export type Usage = typeof Usage.Type

/** Where the project stands: what `sdd-harness status --json` prints. */
export const Snapshot = Schema.Struct({
  /** The planning stages in order: requirements, specs, backlog. `NOT_STARTED` before a stage first ran. */
  stages: Schema.Array(Schema.Struct({ name: Schema.String, status: Schema.String, attempts: Schema.Number })),
  /** The backlog's tasks, and how many have each status. */
  tasks: Schema.Struct({ total: Schema.Number, counts: Schema.Record(Schema.String, Schema.Number) }),
  /** Tasks being worked on, each at its ladder step (`implement`, `fix`, ...) and attempt. */
  running: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.String, step: Schema.String, attempt: Schema.Number, of: Schema.Number }),
  ),
  next: Schema.NullOr(Schema.Struct({ id: Schema.String, title: Schema.String })),
  /** Null until the first attempt reported its token use. */
  cost: Schema.NullOr(Usage),
  /** The process id of the run working on the project, or null when none is. */
  runner: Schema.NullOr(Schema.Number),
  /** The files the status is read from. */
  files: Schema.Array(Schema.String),
})
export type Snapshot = typeof Snapshot.Type

/**
 * What the project plugin tells the terminal UI. `status` is null when the folder is not a project or the project tool
 * could not say; `changed` says the project's state files moved, so the panel reads the status again.
 */
export const Definition = Rpc.define({
  id: "sdd.project",
  methods: {
    status: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.NullOr(Snapshot)),
    },
  },
  events: {
    /** The project folder whose files changed: a panel showing another project ignores it. */
    changed: { schema: Schema.toStandardSchemaV1(Schema.Struct({ directory: Schema.String })) },
  },
})
