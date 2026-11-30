// What the terminal UI's skills page asks the server part for.
import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

export const ReportRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  /** The SKILL.md file, or where a skill without one comes from. */
  location: Schema.String,
  /** How the skill is offered and run, and what it costs. */
  facts: Schema.Array(Schema.String),
  /** What to look at: fields not applied, problems, clashes. */
  notes: Schema.Array(Schema.String),
  /** Present when `/skill install` put it there. */
  installed: Schema.optionalKey(
    Schema.Struct({ scope: Schema.Literals(["project", "user"]), source: Schema.String, installedAt: Schema.String }),
  ),
})
export type ReportRow = typeof ReportRow.Type

export const Report = Schema.Struct({
  summary: Schema.String,
  total: Schema.Number,
  offered: Schema.Number,
  listedTokens: Schema.Number,
  listedChars: Schema.Number,
  budgetChars: Schema.Number,
  rows: Schema.Array(ReportRow),
})
export type Report = typeof Report.Type

export const Definition = Rpc.define({
  id: "opencode.skills",
  methods: {
    /** The `/skill doctor` report, with what `/skill` installed. */
    report: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Report),
    },
    /** Runs `/skill <text>`, such as `update deploy` or `remove deploy`, and returns its reply. */
    run: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ text: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ summary: Schema.String, text: Schema.String })),
    },
  },
  events: {
    /** The skills changed, so a page showing them should ask again. */
    changed: { schema: Schema.toStandardSchemaV1(Schema.Struct({})) },
  },
})
