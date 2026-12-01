import { describe as group, expect, test } from "bun:test"
import { describe, evaluate } from "./domain.js"

const policy = { providers: { local: { rule: "trusted" as const }, mistral: { rule: "trusted" as const } } }

group("evaluate", () => {
  test("keeps the providers the policy allows and hides every other one", () => {
    expect(evaluate(policy, ["local", "anthropic", "mistral", "opencode"])).toEqual({
      hidden: [
        { providerID: "anthropic", reason: "not in the EU residency policy" },
        { providerID: "opencode", reason: "not in the EU residency policy" },
      ],
    })
  })

  test("hides everything under an empty policy", () => {
    expect(evaluate({ providers: {} }, ["local"]).hidden.map((item) => item.providerID)).toEqual(["local"])
  })
})

group("describe", () => {
  test("lists each hidden provider with its reason", () => {
    expect(
      describe([
        { providerID: "anthropic", reason: "not in the EU residency policy" },
        { providerID: "opencode", reason: "not in the EU residency policy" },
      ]),
    ).toBe("anthropic: not in the EU residency policy; opencode: not in the EU residency policy")
    expect(describe([])).toBe("")
  })
})
