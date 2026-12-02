import { describe, expect, test } from "bun:test"
import { makeAttribution } from "./use-case.js"

const model = { providerID: "mistral", id: "devstral" }

describe("makeAttribution", () => {
  test("ties the agent's command to its Session's model, once", () => {
    const attribution = makeAttribution()
    attribution.requested("ses_1", model)
    attribution.started({ id: "call_1", tool: "shell", sessionID: "ses_1", input: { command: "git commit -m x" } })
    expect(attribution.take("git commit -m x")).toEqual({ model })
    expect(attribution.take("git commit -m x")).toBeUndefined()
  })

  test("follows a command another hook changed after the call started", () => {
    const attribution = makeAttribution()
    const call = { id: "call_1", tool: "shell", sessionID: "ses_1", input: { command: "git commit" } }
    attribution.started(call)
    call.input = { command: "git commit -m fixed" }
    expect(attribution.take("git commit -m fixed")).toEqual({ model: undefined })
  })

  test("leaves commands no agent call started, and calls that ended without one", () => {
    const attribution = makeAttribution()
    attribution.started({ id: "call_1", tool: "read", sessionID: "ses_1", input: { command: "git commit" } })
    attribution.started({ id: "call_2", tool: "shell", sessionID: "ses_1", input: { command: "git push" } })
    attribution.ended("call_2")
    expect(attribution.take("git commit")).toBeUndefined()
    expect(attribution.take("git push")).toBeUndefined()
  })
})
