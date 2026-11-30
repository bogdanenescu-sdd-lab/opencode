import { describe, expect, test } from "bun:test"
import { parseSkill } from "../catalog/domain.js"
import { createToolLimits, type Evaluation } from "./use-case.js"

const skills = new Map(
  [
    parseSkill({
      id: "commit",
      path: "/s/commit/SKILL.md",
      text: "---\nallowed-tools: Bash(git add:*) Bash(git commit:*) Read\ndisallowed-tools: Write WebFetch\n---\n",
    }),
    parseSkill({ id: "plain", path: "/s/plain/SKILL.md", text: "No rules.\n" }),
  ].map((spec) => [spec.id, spec]),
)
const check = (limits: ReturnType<typeof createToolLimits>, input: Omit<Evaluation, "sessionID">) => {
  const evaluation: Evaluation = { sessionID: "ses_1", ...input }
  limits.evaluate(evaluation)
  return evaluation
}

describe("createToolLimits", () => {
  test("nothing changes until a skill with rules is loaded", () => {
    const limits = createToolLimits((id) => skills.get(id))
    limits.activate("ses_1", "plain")
    expect(check(limits, { action: "shell", resources: ["git add ."], effect: "ask" }).effect).toBe("ask")
  })

  test("allowed tools turn an ask into allow, only when every resource is covered", () => {
    const limits = createToolLimits((id) => skills.get(id))
    limits.activate("ses_1", "commit")
    expect(check(limits, { action: "shell", resources: ["git add .", "git commit -m x"], effect: "ask" }).effect).toBe(
      "allow",
    )
    expect(check(limits, { action: "shell", resources: ["git add .", "git push"], effect: "ask" }).effect).toBe("ask")
  })

  test("allowed tools never override a deny", () => {
    const limits = createToolLimits((id) => skills.get(id))
    limits.activate("ses_1", "commit")
    expect(check(limits, { action: "read", resources: ["/etc/shadow"], effect: "deny" }).effect).toBe("deny")
  })

  test("disallowed tools deny, even what config allows, and say which skill", () => {
    const limits = createToolLimits((id) => skills.get(id))
    limits.activate("ses_1", "commit")
    const result = check(limits, { action: "edit", resources: ["src/app.ts"], effect: "allow" })
    expect(result.effect).toBe("deny")
    expect(result.message).toBe('The "commit" skill does not allow this (edit).')
  })

  test("rules end with the user's next message, and stay within their session", () => {
    const limits = createToolLimits((id) => skills.get(id))
    limits.activate("ses_1", "commit")
    expect(check(limits, { action: "webfetch", resources: ["https://x"], effect: "allow" }).effect).toBe("deny")
    const other: Evaluation = { sessionID: "ses_2", action: "webfetch", resources: ["https://x"], effect: "allow" }
    limits.evaluate(other)
    expect(other.effect).toBe("allow")
    limits.clear("ses_1")
    expect(check(limits, { action: "webfetch", resources: ["https://x"], effect: "allow" }).effect).toBe("allow")
  })

  test("hides the tools a skill disallows entirely", () => {
    const limits = createToolLimits((id) => skills.get(id))
    limits.activate("ses_1", "commit")
    expect(limits.hiddenTools("ses_1")).toEqual(["write", "edit", "patch", "webfetch"])
    expect(limits.hiddenTools("ses_2")).toEqual([])
  })
})
