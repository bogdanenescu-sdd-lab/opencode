import { describe, expect, test } from "bun:test"
import { metadataKey, readPlanState, writePlanState } from "./plan-state.js"

describe("plan state", () => {
  test("round-trips through session metadata and keeps other keys", () => {
    const metadata = writePlanState({ title: "kept" }, { previousAgent: "build" })
    expect(metadata).toEqual({ title: "kept", [metadataKey]: { previousAgent: "build" } })
    expect(readPlanState(metadata)).toEqual({ previousAgent: "build" })
  })

  test("clearing removes only the plan key", () => {
    expect(writePlanState({ title: "kept", [metadataKey]: { previousAgent: "build" } }, undefined)).toEqual({
      title: "kept",
    })
  })

  test("ignores missing or malformed state", () => {
    expect(readPlanState(undefined)).toBeUndefined()
    expect(readPlanState({ [metadataKey]: "build" })).toBeUndefined()
    expect(readPlanState({ [metadataKey]: { previousAgent: 3 } })).toBeUndefined()
  })
})
