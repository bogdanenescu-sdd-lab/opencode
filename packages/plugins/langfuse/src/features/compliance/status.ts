import { hostOf, type ComplianceStatus } from "../../shared/compliance.js"
import type { Settings } from "../../shared/settings.js"
import { dataRegion } from "../residency/domain.js"

/**
 * What `/compliance` reports about Langfuse tracing. `off` names why it is off: options that can't be used, or no
 * keys.
 */
export function langfuseStatus(settings: Settings | undefined, off: string | undefined): ComplianceStatus {
  if (settings === undefined || off !== undefined)
    return {
      version: 1,
      control: "Langfuse tracing",
      state: settings === undefined ? "invalid" : "off",
      ...(off === undefined ? {} : { problem: off }),
      facts: [],
      recipients: [],
      retention: [],
      measures: [],
    }
  const where = dataRegion(settings.host)
  const host = hostOf(settings.host)
  return {
    version: 1,
    control: "Langfuse tracing",
    state: "on",
    facts: [
      { label: "Langfuse", value: `${host}, in ${where.region}` },
      { label: "Prompts, answers and tool output", value: settings.captureContent ? "sent" : "not sent" },
      { label: "Deleting a session", value: settings.eraseWithSession ? "deletes its traces" : "leaves its traces" },
    ],
    recipients: [
      {
        name: `Langfuse at ${host}`,
        data: settings.captureContent
          ? "traces of each session: models, tokens, costs and timings, with prompts, answers and tool output"
          : "traces of each session: models, tokens, costs and timings, without content",
        location: where.eu === false ? `${where.region}, outside the EU` : where.region,
      },
    ],
    retention: [
      {
        what: "Langfuse traces",
        period: settings.eraseWithSession
          ? "until the session is deleted, then deleted from Langfuse; otherwise as Langfuse retains them"
          : "as Langfuse retains them",
      },
    ],
    measures: [
      ...(settings.captureContent ? [] : ["Traces carry no prompts, answers or tool output"]),
      ...(settings.eraseWithSession ? ["A deleted session's traces are deleted from Langfuse"] : []),
    ],
  }
}
