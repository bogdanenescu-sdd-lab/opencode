import { Schema } from "effect"
import type { Hidden } from "../guard/domain.js"

/**
 * One day's model requests, summed by provider, model and the host they actually went to. Counts rather than one line
 * per request keep the record small; nothing of a prompt or answer is kept.
 */
export const EgressRow = Schema.Struct({
  providerID: Schema.String,
  modelID: Schema.String,
  host: Schema.String,
  count: Schema.Number,
  /** Milliseconds since the epoch of the day's first and latest request. */
  first: Schema.Number,
  last: Schema.Number,
  /** Why the policy hides this model, when a request went to it anyway. */
  flagged: Schema.optionalKey(Schema.String),
})
export type EgressRow = typeof EgressRow.Type

export const EgressDay = Schema.Array(EgressRow)

export interface Request {
  readonly providerID: string
  readonly modelID: string
  readonly host: string
  readonly at: number
  readonly flagged?: string
}

/** Days are kept this long, about six months, then dropped. */
export const retentionDays = 180

export const keyPrefix = "egress/"

/** The storage key of the day a request happened on, in UTC: `egress/2026-12-02`. */
export function dayKey(at: number) {
  return `${keyPrefix}${new Date(at).toISOString().slice(0, 10)}`
}

/** Whether a day's record is older than the retention period. */
export function expired(key: string, now: number) {
  const day = Date.parse(key.slice(keyPrefix.length))
  return Number.isFinite(day) && now - day > (retentionDays + 1) * 86_400_000
}

/** Adds one request to a day's rows. */
export function record(rows: readonly EgressRow[], request: Request): EgressRow[] {
  const same = (row: EgressRow) =>
    row.providerID === request.providerID && row.modelID === request.modelID && row.host === request.host
  const existing = rows.find(same)
  const flag = request.flagged === undefined ? {} : { flagged: request.flagged }
  if (!existing)
    return [
      ...rows,
      {
        providerID: request.providerID,
        modelID: request.modelID,
        host: request.host,
        count: 1,
        first: request.at,
        last: request.at,
        ...flag,
      },
    ]
  return rows.map((row) =>
    same(row) ? { ...row, count: row.count + 1, last: Math.max(row.last, request.at), ...flag } : row,
  )
}

/** Why a request to this model is outside the policy, or undefined when the policy offers it. */
export function flagReason(hidden: readonly Hidden[], providerID: string, modelID: string) {
  return hidden.find(
    (item) => item.providerID === providerID && (item.modelID === undefined || item.modelID === modelID),
  )?.reason
}
