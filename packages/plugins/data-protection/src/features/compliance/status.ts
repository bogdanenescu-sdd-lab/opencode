import type { ComplianceStatus } from "../../shared/compliance.js"
import type { SettingsResult } from "../../shared/settings.js"

const piiModes = {
  mask: "masked before each request reaches the model",
  warn: "found and logged, but sent unchanged",
  off: "not looked for",
}

const injectionModes = {
  fence: "sent with a notice to treat it as data",
  block: "withheld from the model",
  warn: "logged only",
  off: "not screened",
}

/** What `/compliance` reports about data protection, from the settings in force. */
export function dataProtectionStatus(result: SettingsResult, sha256: string | undefined): ComplianceStatus {
  if (result.status === "off")
    return {
      version: 1,
      control: "Data protection",
      state: "off",
      facts: [],
      recipients: [],
      retention: [{ what: "Sessions", period: "kept until someone deletes them" }],
      measures: [],
    }
  const settings = result.settings
  const pii = settings.pii
  const days = settings.retention?.sessionDays
  return {
    version: 1,
    control: "Data protection",
    state: result.warning === undefined ? "on" : "invalid",
    settings: { path: result.path, ...(sha256 === undefined ? {} : { sha256 }) },
    ...(result.warning === undefined
      ? {}
      : { problem: `The settings could not be read, so the defaults apply: ${result.warning}` }),
    facts: [
      {
        label: "Personal data",
        value: pii.mode === "off" ? piiModes.off : `${pii.detectors.join(", ")}: ${piiModes[pii.mode]}`,
      },
      { label: "Tool output that looks like instructions to an AI", value: injectionModes[settings.injection.mode] },
      {
        label: "Session retention",
        value: days === undefined ? "off" : `sessions inactive for ${days} days are removed`,
      },
      { label: "Requests from people", value: "/gdpr-export and /gdpr-erase export or erase a person's sessions" },
    ],
    recipients: [],
    retention: [
      {
        what: "Sessions, with their prompts, answers and tool output",
        period: days === undefined ? "kept until someone deletes them" : `${days} days after their last activity`,
      },
    ],
    measures: [
      ...(pii.mode === "mask"
        ? ["Personal data masked in what the model receives; the session keeps the original"]
        : []),
      ...(settings.injection.mode === "off" ? [] : ["Tool output screened for instructions injected into it"]),
      ...(days === undefined ? [] : ["Sessions removed after the retention period, with their subagent sessions"]),
      "Export and erasure of a person's sessions on request",
    ],
  }
}
