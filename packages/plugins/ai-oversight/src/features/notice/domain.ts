import { createHash } from "crypto"
import { Option, Schema } from "effect"
import type { NoticeSettings } from "../../shared/settings.js"

/** One acknowledgement: who confirmed reading which version of the notice, and when. */
export const Acknowledgement = Schema.Struct({
  /** ISO 8601. */
  time: Schema.String,
  user: Schema.String,
  host: Schema.String,
  version: Schema.String,
  title: Schema.String,
})
export type Acknowledgement = typeof Acknowledgement.Type

export const recordFileName = "acknowledgements.jsonl"

/** The notice's version: the administrator's, or one derived from its wording, so changing the wording asks again. */
export function noticeVersion(notice: NoticeSettings) {
  if (notice.version !== undefined) return notice.version
  const wording = JSON.stringify([notice.title, notice.text, notice.policyUrl ?? ""])
  return `text-${createHash("sha256").update(wording).digest("hex").slice(0, 12)}`
}

/** The notice as shown: its text, then the policy link when there is one. */
export function noticeMessage(notice: NoticeSettings) {
  return notice.policyUrl === undefined ? notice.text : `${notice.text}\n\nPolicy: ${notice.policyUrl}`
}

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Acknowledgement))

/** The acknowledgements in a record file. Lines that aren't acknowledgements, such as a torn last line, are skipped. */
export function parseRecord(text: string) {
  return text.split("\n").flatMap((line) => (line.trim() === "" ? [] : Option.toArray(decodeLine(line))))
}

/** Whether this user has acknowledged this version of the notice. */
export function isAcknowledged(records: readonly Acknowledgement[], user: string, version: string) {
  return records.some((record) => record.user === user && record.version === version)
}
