import { describe, expect, test } from "bun:test"
import { sessionHash, toEntry, type AuditEvent } from "./domain.js"

const at = Date.parse("2026-12-02T07:16:54.271Z")
const actor = { user: "ana", host: "laptop-7" }
const sessionID = "ses_dcf710ff9ffe5o8Q9RimnBMQMQ"
const session = sessionHash(sessionID)

/** An event as OpenCode delivers it, with only the fields the record reads filled in realistically. */
function event(type: string, data: Record<string, unknown>) {
  return { id: "evt_1", type, created: at, data: { sessionID, ...data } } as unknown as AuditEvent
}

const entry = (type: string, data: Record<string, unknown>, tools = new Map<string, string>()) =>
  toEntry(event(type, data), at, actor, tools)

describe("toEntry", () => {
  test("records who started a session where, without its title", () => {
    expect(
      entry("session.created", {
        projectID: "prj_1",
        slug: "brave-fox",
        title: "Fix the payroll export",
        agent: "build",
      }),
    ).toEqual({
      time: "2026-12-02T07:16:54.271Z",
      event: "session.created",
      session,
      user: "ana",
      host: "laptop-7",
      project: "prj_1",
      agent: "build",
    })
  })

  test("records a prompt by where it came from, never its text", () => {
    const recorded = entry("session.inbox.enqueued", {
      item: { type: "user", payload: { prompt: { text: "Customer IBAN FR1420041010050500013M02606" } } },
    })
    expect(recorded).toMatchObject({ event: "prompt", source: "user" })
    expect(JSON.stringify(recorded)).not.toContain("IBAN")
    expect(entry("session.inbox.enqueued", { item: { type: "compaction" } })).toBeUndefined()
  })

  test("records each model request and its response with provider, model, tokens and cost", () => {
    expect(
      entry("session.step.started", {
        assistantMessageID: "msg_1",
        agent: "build",
        model: { providerID: "mistral", id: "mistral-large-latest", variant: "default" },
        started: at,
      }),
    ).toMatchObject({
      event: "model.request",
      agent: "build",
      provider: "mistral",
      model: "mistral-large-latest",
      variant: "default",
      step: "msg_1",
    })
    expect(
      entry("session.step.ended", {
        assistantMessageID: "msg_1",
        finish: "stop",
        cost: 0.0042,
        tokens: { input: 1200, output: 300, reasoning: 100, cache: { read: 800, write: 0 } },
      }),
    ).toMatchObject({ event: "model.response", finish: "stop", inputTokens: 2000, outputTokens: 400, cost: 0.0042 })
  })

  test("records failures by kind, never by message, which can quote content", () => {
    const failed = entry("session.step.failed", {
      assistantMessageID: "msg_1",
      error: { type: "content-filter", message: "The prompt mentions Ana Example" },
    })
    expect(failed).toMatchObject({ event: "model.failed", error: "content-filter" })
    expect(JSON.stringify(failed)).not.toContain("Example")
    expect(entry("session.execution.failed", { error: { type: "provider", message: "x" } })).toMatchObject({
      error: "provider",
    })
  })

  test("names a tool call by the name its input started with, and records its outcome without input or output", () => {
    const tools = new Map<string, string>()
    expect(
      entry("session.tool.input.started", { assistantMessageID: "msg_1", id: "call_1", name: "shell" }, tools),
    ).toBeUndefined()
    const called = entry(
      "session.tool.called",
      { assistantMessageID: "msg_1", id: "call_1", input: { command: "cat ~/.ssh/id_rsa" }, executed: true },
      tools,
    )
    expect(called).toMatchObject({ event: "tool.call", tool: "shell", call: "call_1" })
    expect(JSON.stringify(called)).not.toContain("ssh")
    expect(
      entry("session.tool.success", { assistantMessageID: "msg_1", id: "call_1", content: [], executed: true }, tools),
    ).toMatchObject({ event: "tool.result", outcome: "success" })
    expect(tools.size).toBe(0)
    expect(
      entry("session.tool.failed", { assistantMessageID: "m", id: "call_2", error: { type: "timeout", message: "" } }),
    ).toMatchObject({ outcome: "failed", error: "timeout" })
    expect(
      entry("session.tool.called", { assistantMessageID: "m", id: "call_9", input: {}, executed: true }),
    ).toMatchObject({ tool: "unknown" })
  })

  test("records permission requests by action and count of resources, and the decision", () => {
    const asked = entry("permission.asked", {
      id: "per_1",
      action: "edit",
      resources: ["/Users/ana/contracts/acme.docx", "/Users/ana/contracts/beta.docx"],
    })
    expect(asked).toMatchObject({ event: "permission.request", request: "per_1", action: "edit", resources: 2 })
    expect(JSON.stringify(asked)).not.toContain("contracts")
    expect(entry("permission.replied", { requestID: "per_1", reply: "once" })).toMatchObject({
      event: "permission.decision",
      request: "per_1",
      reply: "once",
    })
  })

  test("records compaction and deletion, and leaves the user out when the settings say so", () => {
    expect(entry("session.compaction.started", { reason: "auto" })).toMatchObject({
      event: "compaction",
      reason: "auto",
    })
    expect(toEntry(event("session.deleted", {}), at, undefined, new Map())).toEqual({
      time: "2026-12-02T07:16:54.271Z",
      event: "session.deleted",
      session,
    })
  })
})

describe("sessionHash", () => {
  test("is short, stable, and does not contain the session ID", () => {
    expect(sessionHash(sessionID)).toHaveLength(16)
    expect(sessionHash(sessionID)).toBe(sessionHash(sessionID))
    expect(sessionHash(sessionID)).not.toBe(sessionHash("ses_other"))
  })
})
