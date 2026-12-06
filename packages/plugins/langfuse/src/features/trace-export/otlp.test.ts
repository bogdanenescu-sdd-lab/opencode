import { describe, expect, test } from "bun:test"
import type { FinishedTurn, StepSpan } from "../../shared/turns.js"
import { resourceSpans, turnSpans, type OtlpSpan } from "./otlp.js"

const context = { environment: "opencode", release: "2.4.3" }
const step = (overrides: Partial<StepSpan> = {}): StepSpan => ({
  id: "s1",
  messageID: "msg_1",
  index: 1,
  agent: "build",
  provider: "lmstudio",
  model: "example-model",
  startedAt: 1_100,
  firstTokenAt: 1_600,
  streamedAt: 2_000,
  endedAt: 2_200,
  finish: "tool-calls",
  usage: { input: 1200, output: 340, reasoning: 50, cacheRead: 800, cacheWrite: 0 },
  cost: 0.0019,
  tools: [{ id: "t1", callID: "call_1", name: "read", startedAt: 2_050, endedAt: 2_150, status: "ok" }],
  ...overrides,
})
const turn = (overrides: Partial<FinishedTurn> = {}): FinishedTurn => ({
  traceId: "a".repeat(32),
  rootId: "r1",
  sessionID: "ses_1",
  startedAt: 1_000,
  endedAt: 2_300,
  outcome: "succeeded",
  directory: "/work/project",
  steps: [step()],
  dropped: 0,
  prompts: [],
  pending: [],
  contentChars: 0,
  compactions: [],
  ...overrides,
})

const attributes = (span: OtlpSpan | undefined) =>
  Object.fromEntries(
    (span?.attributes ?? []).map((item) => [
      item.key,
      "stringValue" in item.value
        ? item.value.stringValue
        : "intValue" in item.value
          ? Number(item.value.intValue)
          : "boolValue" in item.value
            ? item.value.boolValue
            : item.value.doubleValue,
    ]),
  )
const named = (spans: OtlpSpan[], name: string) => spans.find((span) => span.name === name)

describe("turnSpans", () => {
  test("makes one span for the turn, one per model call and one per tool call, linked as a tree", () => {
    const spans = turnSpans(turn(), context)
    expect(spans.map((span) => [span.name, span.spanId, span.parentSpanId])).toEqual([
      ["turn", "r1", undefined],
      ["step 1", "s1", "r1"],
      ["read", "t1", "s1"],
    ])
    expect(new Set(spans.map((span) => span.traceId))).toEqual(new Set(["a".repeat(32)]))
  })

  test("every span carries the session, environment and release", () => {
    for (const span of turnSpans(turn(), context)) {
      expect(attributes(span)).toMatchObject({
        "langfuse.session.id": "ses_1",
        "langfuse.environment": "opencode",
        "langfuse.release": "2.4.3",
      })
    }
  })

  test("the turn is an agent observation with the trace name, tags and counts", () => {
    const root = attributes(named(turnSpans(turn(), context), "turn"))
    expect(root).toMatchObject({
      "langfuse.observation.type": "agent",
      "langfuse.trace.name": "opencode turn",
      "langfuse.trace.tags": '["opencode","build"]',
      "langfuse.observation.metadata.agent": "build",
      "langfuse.observation.metadata.directory": "/work/project",
      "langfuse.observation.metadata.outcome": "succeeded",
      "langfuse.observation.metadata.steps": 1,
      "langfuse.observation.metadata.tool_calls": 1,
    })
    expect(root["langfuse.observation.level"]).toBeUndefined()
    expect(root["langfuse.observation.metadata.dropped"]).toBeUndefined()
  })

  test("a model call is a generation with the model, tokens, cost and time to first token", () => {
    const spans = turnSpans(turn(), context)
    const generation = named(spans, "step 1")
    const values = attributes(generation)
    expect(values).toMatchObject({
      "langfuse.observation.type": "generation",
      "langfuse.observation.model.name": "example-model",
      "langfuse.observation.completion_start_time": new Date(1_600).toISOString(),
      "langfuse.observation.metadata.provider": "lmstudio",
      "langfuse.observation.metadata.finish": "tool-calls",
    })
    expect(JSON.parse(String(values["langfuse.observation.usage_details"]))).toEqual({
      input: 1200,
      output: 340,
      total: 2390,
      reasoning: 50,
      cache_read: 800,
      cache_write: 0,
    })
    expect(JSON.parse(String(values["langfuse.observation.cost_details"]))).toEqual({ total: 0.0019 })
    // The model call ends when its response has been read, before the tool runs.
    expect(generation?.startTimeUnixNano).toBe("1100000000")
    expect(generation?.endTimeUnixNano).toBe("2000000000")
  })

  test("free local models have no cost details", () => {
    const values = attributes(named(turnSpans(turn({ steps: [step({ cost: 0 })] }), context), "step 1"))
    expect(values["langfuse.observation.cost_details"]).toBeUndefined()
    expect(values["langfuse.observation.usage_details"]).toBeDefined()
  })

  test("a tool call is a tool observation with its call id and duration", () => {
    const tool = named(turnSpans(turn(), context), "read")
    expect(attributes(tool)).toMatchObject({
      "langfuse.observation.type": "tool",
      "langfuse.observation.metadata.call_id": "call_1",
    })
    expect([tool?.startTimeUnixNano, tool?.endTimeUnixNano]).toEqual(["2050000000", "2150000000"])
  })

  test("failures are errors with their kind and status, never their message", () => {
    const spans = turnSpans(
      turn({
        outcome: "failed",
        error: { type: "api", status: 400 },
        steps: [
          step({
            error: { type: "api", status: 400 },
            tools: [
              {
                id: "t1",
                callID: "c",
                name: "edit",
                startedAt: 1,
                endedAt: 2,
                status: "error",
                error: { type: "tool" },
              },
            ],
          }),
        ],
      }),
      context,
    )
    expect(attributes(named(spans, "turn"))).toMatchObject({
      "langfuse.observation.level": "ERROR",
      "langfuse.observation.status_message": "api (HTTP 400)",
    })
    expect(named(spans, "turn")?.status).toEqual({ code: 2, message: "api (HTTP 400)" })
    expect(attributes(named(spans, "step 1"))["langfuse.observation.level"]).toBe("ERROR")
    expect(attributes(named(spans, "edit"))["langfuse.observation.status_message"]).toBe("tool")
  })

  test("an interrupted turn is a warning, and its unfinished work ends with the turn", () => {
    const spans = turnSpans(
      turn({
        outcome: "interrupted",
        reason: "user",
        steps: [
          step({
            endedAt: undefined,
            streamedAt: undefined,
            tools: [{ id: "t1", callID: "c", name: "shell", startedAt: 2_100, status: "running" }],
          }),
        ],
      }),
      context,
    )
    expect(attributes(named(spans, "turn"))).toMatchObject({
      "langfuse.observation.level": "WARNING",
      "langfuse.observation.status_message": "Interrupted (user)",
    })
    expect(named(spans, "step 1")?.endTimeUnixNano).toBe("2300000000")
    expect(attributes(named(spans, "step 1"))["langfuse.observation.metadata.incomplete"]).toBe(true)
    expect(named(spans, "shell")?.endTimeUnixNano).toBe("2300000000")
    expect(attributes(named(spans, "shell"))["langfuse.observation.metadata.incomplete"]).toBe(true)
  })

  test("reports how much was dropped by a limit", () => {
    expect(
      attributes(named(turnSpans(turn({ dropped: 7 }), context), "turn"))["langfuse.observation.metadata.dropped"],
    ).toBe(7)
  })

  test("sends no prompts, answers, tool input or output, and no error messages", () => {
    const keys = turnSpans(turn(), context).flatMap((span) => span.attributes.map((item) => item.key))
    expect(keys.filter((key) => /\.(input|output)$|gen_ai\.|prompt|completion$/.test(key))).toEqual([])
    expect(keys).not.toContain("langfuse.observation.input")
    expect(keys).not.toContain("langfuse.observation.output")
  })

  test("times are whole nanosecond strings and a span never ends before it starts", () => {
    const spans = turnSpans(turn({ steps: [step({ streamedAt: 900 })] }), context)
    for (const span of spans) expect(BigInt(span.endTimeUnixNano) >= BigInt(span.startTimeUnixNano)).toBe(true)
    expect(named(spans, "turn")?.startTimeUnixNano).toBe("1000000000")
  })
})

describe("resourceSpans", () => {
  test("wraps spans in the OTLP shape with the service and version", () => {
    const body = resourceSpans(turnSpans(turn(), context), "2.4.3")
    expect(body.resourceSpans).toHaveLength(1)
    expect(body.resourceSpans[0]?.resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "opencode" } },
      { key: "service.version", value: { stringValue: "2.4.3" } },
    ])
    expect(body.resourceSpans[0]?.scopeSpans[0]?.spans).toHaveLength(3)
  })
})

describe("turnSpans with content", () => {
  const withContent = turn({
    prompts: ["Fix the test"],
    steps: [
      step({
        input: [{ role: "user", text: "Fix the test" }],
        output: "Let me look.",
        tools: [
          {
            id: "t1",
            callID: "call_1",
            name: "read",
            startedAt: 2_050,
            endedAt: 2_150,
            status: "ok",
            input: '{"path":"a.ts"}',
            output: "export const a = 1",
          },
        ],
      }),
      step({
        id: "s2",
        index: 2,
        input: [{ role: "tool", name: "read", text: "export const a = 1" }],
        output: "Done.",
        tools: [],
      }),
    ],
  })

  test("the turn has the prompts as input and the last answer as output", () => {
    const root = attributes(named(turnSpans(withContent, context), "turn"))
    expect(root["langfuse.observation.input"]).toBe('"Fix the test"')
    expect(root["langfuse.observation.output"]).toBe('"Done."')
  })

  test("a model call has what was new for it as chat messages, and what it wrote", () => {
    const spans = turnSpans(withContent, context)
    const first = attributes(named(spans, "step 1"))
    expect(JSON.parse(String(first["langfuse.observation.input"]))).toEqual([{ role: "user", content: "Fix the test" }])
    expect(JSON.parse(String(first["langfuse.observation.output"]))).toEqual({
      role: "assistant",
      content: "Let me look.",
    })
    const second = attributes(named(spans, "step 2"))
    expect(JSON.parse(String(second["langfuse.observation.input"]))).toEqual([
      { role: "tool", name: "read", content: "export const a = 1" },
    ])
  })

  test("a tool call has its input as JSON and its result as a string", () => {
    const tool = attributes(named(turnSpans(withContent, context), "read"))
    expect(tool["langfuse.observation.input"]).toBe('{"path":"a.ts"}')
    expect(tool["langfuse.observation.output"]).toBe('"export const a = 1"')
  })

  test("a failure shows its message when there is one", () => {
    const spans = turnSpans(
      turn({ outcome: "failed", error: { type: "api", status: 400, message: "context too long" } }),
      context,
    )
    expect(attributes(named(spans, "turn"))["langfuse.observation.status_message"]).toBe(
      "api (HTTP 400): context too long",
    )
  })
})

describe("turnSpans for subagents, automations and compactions", () => {
  test("a subagent's turn joins the parent's trace under the tool call and uses the parent's session", () => {
    const spans = turnSpans(
      turn({
        sessionID: "child_ses",
        parentSessionID: "parent_ses",
        link: { traceId: "b".repeat(32), spanId: "parent-tool", sessionID: "parent_ses" },
      }),
      context,
    )
    expect(new Set(spans.map((span) => span.traceId))).toEqual(new Set(["b".repeat(32)]))
    const root = named(spans, "subagent (build)")
    expect(root?.parentSpanId).toBe("parent-tool")
    const values = attributes(root)
    // Trace-level fields belong to the trace's own root, not to a nested turn.
    expect(values["langfuse.trace.name"]).toBeUndefined()
    expect(values["langfuse.trace.tags"]).toBeUndefined()
    expect(values).toMatchObject({
      "langfuse.session.id": "parent_ses",
      "langfuse.observation.metadata.session_id": "child_ses",
      "langfuse.observation.metadata.parent_session_id": "parent_ses",
    })
    for (const span of spans) expect(attributes(span)["langfuse.session.id"]).toBe("parent_ses")
  })

  test("a turn that starts its own trace carries the trace name and tags", () => {
    const values = attributes(named(turnSpans(turn(), context), "turn"))
    expect(values["langfuse.trace.name"]).toBe("opencode turn")
    expect(values["langfuse.session.id"]).toBe("ses_1")
    expect(values["langfuse.observation.metadata.session_id"]).toBe("ses_1")
  })

  test("an automation run is tagged and described", () => {
    const values = attributes(
      named(
        turnSpans(
          turn({ parentSessionID: "owner", automation: { id: "auto_1", name: "nightly", run: 3, late: true } }),
          context,
        ),
        "turn",
      ),
    )
    expect(JSON.parse(String(values["langfuse.trace.tags"]))).toEqual(["opencode", "build", "automation"])
    expect(values).toMatchObject({
      "langfuse.observation.metadata.automation_id": "auto_1",
      "langfuse.observation.metadata.automation_name": "nightly",
      "langfuse.observation.metadata.automation_run": 3,
      "langfuse.observation.metadata.automation_late": true,
      "langfuse.observation.metadata.parent_session_id": "owner",
    })
  })

  test("a child session that is not a linked subagent is tagged as a child session", () => {
    const values = attributes(named(turnSpans(turn({ parentSessionID: "owner" }), context), "turn"))
    expect(JSON.parse(String(values["langfuse.trace.tags"]))).toEqual(["opencode", "build", "child-session"])
  })

  test("a compaction is a generation under the turn with its model, tokens and cost", () => {
    const spans = turnSpans(
      turn({
        compactions: [
          {
            id: "k1",
            reason: "auto",
            startedAt: 1_500,
            endedAt: 1_900,
            model: { provider: "lmstudio", id: "example-model" },
            usage: { input: 9000, output: 400, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
            cost: 0.02,
          },
          { id: "k2", reason: "manual", startedAt: 2_000, error: { type: "api", status: 500 } },
        ],
      }),
      context,
    )
    const [first, second] = spans.filter((span) => span.name === "compaction")
    expect(first?.parentSpanId).toBe("r1")
    expect(attributes(first)).toMatchObject({
      "langfuse.observation.type": "generation",
      "langfuse.observation.model.name": "example-model",
      "langfuse.observation.metadata.reason": "auto",
    })
    expect(JSON.parse(String(attributes(first)["langfuse.observation.usage_details"])).total).toBe(9400)
    expect(JSON.parse(String(attributes(first)["langfuse.observation.cost_details"]))).toEqual({ total: 0.02 })
    expect(attributes(second)).toMatchObject({
      "langfuse.observation.level": "ERROR",
      "langfuse.observation.status_message": "api (HTTP 500)",
    })
  })

  test("a compaction summary is only present when it was captured", () => {
    const base = { id: "k1", reason: "auto" as const, startedAt: 1_500, endedAt: 1_900 }
    const without = attributes(
      turnSpans(turn({ compactions: [base] }), context).find((span) => span.name === "compaction"),
    )
    expect(without["langfuse.observation.output"]).toBeUndefined()
    const withSummary = attributes(
      turnSpans(turn({ compactions: [{ ...base, output: "We fixed the test." }] }), context).find(
        (span) => span.name === "compaction",
      ),
    )
    expect(JSON.parse(String(withSummary["langfuse.observation.output"]))).toEqual({
      role: "assistant",
      content: "We fixed the test.",
    })
  })
})
