import type { ComplianceStatus } from "../../shared/compliance.js"
import type { SettingsResult } from "../../shared/settings.js"
import { noticeVersion } from "../notice/domain.js"

/** OpenCode's system configuration, where the EU profile is installed, as read when the plugin started. */
export interface SystemConfig {
  readonly path: string
  readonly sha256: string
  /** Whether it is this fork's EU profile, by the line it starts with, possibly with the organisation's changes. */
  readonly euProfile: boolean
}

/** What `/compliance` reports about AI oversight, and about the system configuration it sits beside. */
export function aiOversightStatus(
  result: SettingsResult,
  sha256: string | undefined,
  system: SystemConfig | undefined,
  platform: NodeJS.Platform,
): ComplianceStatus {
  const profile = {
    label: "System configuration (EU profile)",
    value:
      system === undefined
        ? "none installed"
        : `${system.path}, ${system.euProfile ? "this fork's EU profile" : "not this fork's EU profile"}, SHA-256 ${system.sha256}`,
  }
  if (result.status === "off")
    return {
      version: 1,
      control: "AI oversight",
      state: "off",
      facts: [profile],
      recipients: [],
      retention: [],
      measures: [],
    }
  const settings = { path: result.path, ...(sha256 === undefined ? {} : { sha256 }) }
  if (result.status === "invalid")
    return {
      version: 1,
      control: "AI oversight",
      state: "invalid",
      settings,
      problem: `The settings could not be read, so no notice is shown, no action needs approval and no commit is marked: ${result.error}`,
      facts: [profile],
      recipients: [],
      retention: [],
      measures: [],
    }
  const notice = result.settings.notice
  const highImpact = result.settings.highImpact
  const trailer = result.settings.commitTrailer
  return {
    version: 1,
    control: "AI oversight",
    state: "on",
    settings,
    facts: [
      profile,
      {
        label: "AI use notice",
        value:
          notice === undefined
            ? "off"
            : `"${notice.title}", version ${noticeVersion(notice)}, ${notice.required ? "required" : "may be closed"}`,
      },
      {
        label: "Approval of high-impact actions",
        value:
          highImpact === undefined
            ? "off"
            : highImpact.rules.map((rule) => `${rule.action} ${rule.resource}`).join("; ") || "on, with no rules",
      },
      {
        label: "AI-assisted commits",
        value:
          trailer === undefined
            ? "off"
            : platform === "win32"
              ? `"${trailer.key}" trailer set, but commits are not marked on Windows yet`
              : `marked with "${trailer.key}: opencode <provider/model>"`,
      },
    ],
    recipients: [],
    retention:
      notice === undefined
        ? []
        : [
            {
              what: "Acknowledgements of the AI use notice, on each person's computer",
              period: "kept; the record only grows",
            },
          ],
    measures: [
      ...(notice === undefined
        ? []
        : ["Each person acknowledges a notice on using AI; who acknowledged which version is recorded"]),
      ...(highImpact === undefined
        ? []
        : [
            "A person approves each high-impact action every time; refused in automations and in opencode run without --auto",
          ]),
      ...(trailer === undefined || platform === "win32"
        ? []
        : ["Commits the agent makes are marked as AI-assisted, naming the model"]),
    ],
  }
}
