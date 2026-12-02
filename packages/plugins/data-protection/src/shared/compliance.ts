// The compliance status contract: what each of this fork's EU compliance plugins tells `/compliance` about itself.
// Every one of those plugins carries this same file, since each is installed on its own and none can import another.
// Keep the copies identical; a reader accepts what it can decode and reports the rest as unreadable.

import { createHash } from "crypto"
import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

export const ComplianceStatus = Schema.Struct({
  version: Schema.Literal(1),
  /** The control's name, such as `EU residency`. */
  control: Schema.String,
  /** `invalid` when its settings could not be read; what then applies is in `problem`. */
  state: Schema.Literals(["on", "off", "invalid"]),
  /** The settings in force: their file, and a SHA-256 of its contents as read when the plugin started. */
  settings: Schema.optionalKey(Schema.Struct({ path: Schema.String, sha256: Schema.optionalKey(Schema.String) })),
  problem: Schema.optionalKey(Schema.String),
  /** What the control does, as it is set up, one line each. */
  facts: Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String })),
  /** Who receives data because of this control or through it, what, and where it is processed. */
  recipients: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      data: Schema.String,
      location: Schema.String,
      evidence: Schema.optionalKey(Schema.String),
    }),
  ),
  /** What is kept, and for how long. */
  retention: Schema.Array(Schema.Struct({ what: Schema.String, period: Schema.String })),
  /** Technical and organisational measures in force. */
  measures: Schema.Array(Schema.String),
})
export type ComplianceStatus = typeof ComplianceStatus.Type

/** The status method a plugin answers under `opencode.<plugin>.compliance`. */
export function complianceDefinition<const Id extends string>(id: Id) {
  return Rpc.define({
    id,
    methods: {
      status: {
        input: Schema.toStandardSchemaV1(Schema.Struct({})),
        output: Schema.toStandardSchemaV1(ComplianceStatus),
      },
    },
    events: {},
  })
}

/** The SHA-256 of a settings file, so a report shows exactly which settings were in force. Undefined if unreadable. */
export async function fingerprint(path: string) {
  const file = Bun.file(path)
  if (!(await file.exists())) return undefined
  return createHash("sha256")
    .update(new Uint8Array(await file.arrayBuffer()))
    .digest("hex")
}

/** An endpoint as a report may show it: its host, without credentials, path or query. */
export function hostOf(url: string) {
  const parsed = URL.parse(url)
  return parsed === null ? "an address that cannot be read" : parsed.host
}
