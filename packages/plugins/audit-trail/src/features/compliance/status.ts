import { hostOf, type ComplianceStatus } from "../../shared/compliance.js"
import type { SettingsResult } from "../../shared/settings.js"

/** What `/compliance` reports about the audit trail, from the settings in force. */
export function auditStatus(
  result: SettingsResult,
  sha256: string | undefined,
  /** Whether the copy to a collector started; settings it cannot use turn it off. */
  exporting: boolean,
): ComplianceStatus {
  if (result.status === "off")
    return { version: 1, control: "Audit trail", state: "off", facts: [], recipients: [], retention: [], measures: [] }
  const settings = result.settings
  const collector = settings.export === undefined ? undefined : hostOf(settings.export.endpoint)
  return {
    version: 1,
    control: "Audit trail",
    state: result.warning === undefined ? "on" : "invalid",
    settings: { path: result.path, ...(sha256 === undefined ? {} : { sha256 }) },
    ...(result.warning === undefined
      ? {}
      : { problem: `The settings could not be read, so the defaults apply: ${result.warning}` }),
    facts: [
      { label: "Records", value: "sessions, prompts, model requests and responses, tool calls, permission decisions" },
      { label: "Content", value: "metadata only: no prompts, answers, tool input or output, file paths or errors" },
      { label: "Names the user and computer", value: settings.user ? "yes" : "no" },
      { label: "Folder", value: settings.directory },
      {
        label: "Copy to a collector",
        value:
          collector === undefined
            ? "none"
            : exporting
              ? `OpenTelemetry collector at ${collector}`
              : `${collector}, off: its settings can't be used`,
      },
    ],
    recipients:
      collector !== undefined && exporting
        ? [
            {
              name: `OpenTelemetry collector at ${collector}`,
              data: "the audit record: metadata of OpenCode use, with the user and computer when they are recorded",
              location: "where the organisation runs the collector",
            },
          ]
        : [],
    retention: [{ what: "Audit record files", period: `${settings.retentionDays} days` }],
    measures: [
      "Append-only record, each line hash-chained to the one before; /audit-verify checks the chain",
      "Session IDs hashed; content never recorded",
      "Record files readable by their owner only",
    ],
  }
}
