import { describe, expect, test } from "bun:test"
import { parseSettings } from "../../shared/settings.js"
import { dataProtectionStatus } from "./status.js"

const parse = (text: string) => parseSettings("/etc/opencode/data-protection.jsonc", text)

describe("dataProtectionStatus", () => {
  test("reports masking, screening and session retention as set", () => {
    const status = dataProtectionStatus(parse('{ "retention": { "sessionDays": 90 } }'), "abc")
    expect(status.state).toBe("on")
    expect(status.retention).toEqual([
      { what: "Sessions, with their prompts, answers and tool output", period: "90 days after their last activity" },
    ])
    expect(status.measures).toContain("Sessions removed after the retention period, with their subagent sessions")
  })

  test("without retention, sessions are kept; with masking off, nothing claims it", () => {
    const status = dataProtectionStatus(parse('{ "pii": { "mode": "off" } }'), undefined)
    expect(status.facts).toContainEqual({ label: "Personal data", value: "not looked for" })
    expect(status.measures.join(" ")).not.toContain("masked")
    expect(status.retention[0].period).toBe("kept until someone deletes them")
  })

  test("off and unreadable settings are told apart", () => {
    expect(dataProtectionStatus({ status: "off" }, undefined).state).toBe("off")
    expect(dataProtectionStatus(parse("{ nope"), undefined).state).toBe("invalid")
  })
})
