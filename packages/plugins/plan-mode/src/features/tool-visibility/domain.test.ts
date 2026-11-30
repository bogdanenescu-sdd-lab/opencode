import { describe, expect, test } from "bun:test"
import { visibilityRule } from "./domain.js"

describe("tool visibility", () => {
  test("Plan hides enter_plan; every other agent hides exit_plan", () => {
    expect(visibilityRule("plan")).toEqual({ action: "enter_plan", resource: "*", effect: "deny" })
    expect(visibilityRule("build")).toEqual({ action: "exit_plan", resource: "*", effect: "deny" })
    expect(visibilityRule("my-agent")).toEqual({ action: "exit_plan", resource: "*", effect: "deny" })
  })
})
