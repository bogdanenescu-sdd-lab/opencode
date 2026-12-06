// Sends one hand-made OpenCode-shaped trace to Langfuse over OTLP and reads it back through the v2 API.
// Usage: LANGFUSE_PUBLIC_KEY=pk-... LANGFUSE_SECRET_KEY=sk-... [LANGFUSE_HOST=http://localhost:3000] bun send-test-trace.ts

const host = (process.env.LANGFUSE_HOST ?? "http://localhost:3000").replace(/\/$/, "")
const publicKey = process.env.LANGFUSE_PUBLIC_KEY
const secretKey = process.env.LANGFUSE_SECRET_KEY
if (!publicKey || !secretKey) throw new Error("Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY")
const auth = `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`

type Value = string | number | boolean
const attr = (key: string, value: Value) => ({
  key,
  value:
    typeof value === "string"
      ? { stringValue: value }
      : typeof value === "boolean"
        ? { boolValue: value }
        : Number.isInteger(value)
          ? { intValue: String(value) }
          : { doubleValue: value },
})
const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("")
const nanos = (ms: number) => String(BigInt(ms) * 1_000_000n)

const traceId = hex(16)
const sessionId = `ses_spike_${hex(4)}`
const start = Date.now() - 5_000
const span = (input: {
  readonly id: string
  readonly parent?: string
  readonly name: string
  readonly from: number
  readonly to: number
  readonly attributes: Record<string, Value>
  readonly error?: string
}) => ({
  traceId,
  spanId: input.id,
  ...(input.parent === undefined ? {} : { parentSpanId: input.parent }),
  name: input.name,
  kind: 1,
  startTimeUnixNano: nanos(input.from),
  endTimeUnixNano: nanos(input.to),
  attributes: Object.entries(input.attributes).map(([key, value]) => attr(key, value)),
  status: input.error === undefined ? { code: 1 } : { code: 2, message: input.error },
})

const root = hex(8)
const step1 = hex(8)
const tool = hex(8)
const step2 = hex(8)
const shared = { "langfuse.session.id": sessionId, "langfuse.environment": "spike", "langfuse.release": "2.4.3" }

const spans = [
  span({
    id: root,
    name: "turn",
    from: start,
    to: start + 4_800,
    attributes: {
      ...shared,
      "langfuse.observation.type": "agent",
      "langfuse.trace.name": "opencode turn",
      "langfuse.trace.tags": JSON.stringify(["opencode", "spike"]),
      "langfuse.trace.metadata.agent": "build",
      "langfuse.observation.metadata.directory": "/work/project",
      "langfuse.observation.input": JSON.stringify("Fix the failing test"),
      "langfuse.observation.output": JSON.stringify("Done: fixed the off-by-one."),
    },
  }),
  span({
    id: step1,
    parent: root,
    name: "step 1",
    from: start + 100,
    to: start + 2_100,
    attributes: {
      ...shared,
      "langfuse.observation.type": "generation",
      "langfuse.observation.model.name": "example-model-30b",
      "langfuse.observation.model.parameters": JSON.stringify({ temperature: 0.2, provider: "ollama" }),
      "langfuse.observation.usage_details": JSON.stringify({
        input: 1200,
        output: 340,
        total: 1540,
        reasoning: 50,
        cache_read: 800,
        cache_write: 0,
      }),
      "langfuse.observation.cost_details": JSON.stringify({ input: 0.0012, output: 0.0007, total: 0.0019 }),
      "langfuse.observation.completion_start_time": new Date(start + 600).toISOString(),
      "langfuse.observation.metadata.finish": "tool-calls",
      "langfuse.observation.metadata.agent": "build",
      "langfuse.observation.input": JSON.stringify([{ role: "user", content: "Fix the failing test" }]),
      "langfuse.observation.output": JSON.stringify({ role: "assistant", content: "Reading the test first." }),
    },
  }),
  span({
    id: tool,
    parent: step1,
    name: "read",
    from: start + 2_150,
    to: start + 2_250,
    attributes: {
      ...shared,
      "langfuse.observation.type": "tool",
      "langfuse.observation.metadata.callId": "call_1",
      "langfuse.observation.input": JSON.stringify({ path: "src/sum.test.ts" }),
      "langfuse.observation.output": JSON.stringify("expect(sum(1, 2)).toBe(3)"),
    },
  }),
  span({
    id: step2,
    parent: root,
    name: "step 2",
    from: start + 2_300,
    to: start + 4_700,
    error: "Context length exceeded",
    attributes: {
      ...shared,
      "langfuse.observation.type": "generation",
      "langfuse.observation.level": "ERROR",
      "langfuse.observation.status_message": "Context length exceeded",
      "langfuse.observation.model.name": "example-model-30b",
      "langfuse.observation.usage_details": JSON.stringify({ input: 5000, output: 0, total: 5000 }),
    },
  }),
]

const body = {
  resourceSpans: [
    {
      resource: { attributes: [attr("service.name", "opencode"), attr("service.version", "2.4.3")] },
      scopeSpans: [{ scope: { name: "opencode-langfuse-spike" }, spans }],
    },
  ],
}

const sent = await fetch(`${host}/api/public/otel/v1/traces`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: auth, "x-langfuse-ingestion-version": "4" },
  body: JSON.stringify(body),
})
console.log(`OTLP export: HTTP ${sent.status} ${(await sent.text()).slice(0, 200)}`)
if (!sent.ok) process.exit(1)

type Row = Record<string, unknown>
const read = async (): Promise<Row[]> => {
  const query = new URLSearchParams({
    traceId,
    fields: "core,basic,time,io,metadata,model,usage,metrics,trace_context",
    limit: "100",
  })
  const response = await fetch(`${host}/api/public/v2/observations?${query}`, { headers: { authorization: auth } })
  if (!response.ok) return []
  return ((await response.json()) as { data: Row[] }).data
}

const deadline = Date.now() + 90_000
const rows = await (async () => {
  while (Date.now() < deadline) {
    const found = await read()
    if (found.length >= spans.length) return found
    await Bun.sleep(2_000)
  }
  return read()
})()
console.log(`Read back ${rows.length} of ${spans.length} observations for trace ${traceId}`)
console.log(JSON.stringify(rows, null, 2))

const byName = new Map(rows.map((row) => [String(row.name), row]))
const checks: Array<[string, boolean]> = []
const check = (label: string, ok: boolean) => checks.push([label, ok])
const generation = byName.get("step 1")
const failed = byName.get("step 2")
const read1 = byName.get("read")
const turn = byName.get("turn")
const usage = (generation?.usageDetails ?? {}) as Record<string, number>
check("all four observations arrived", rows.length === spans.length)
check("turn is an agent observation", turn?.type === "AGENT" || turn?.type === "agent")
check("step 1 is a generation", String(generation?.type).toUpperCase() === "GENERATION")
check("tool call is a TOOL observation", String(read1?.type).toUpperCase() === "TOOL")
check("session id is mapped", generation?.sessionId === sessionId)
check("parent links survive", generation?.parentObservationId === root && read1?.parentObservationId === step1)
check("model name is mapped", generation?.model === "example-model-30b")
check("input and output tokens are mapped", usage.input === 1200 && usage.output === 340)
check("custom usage keys survive (reasoning, cache_read)", usage.reasoning === 50 && usage.cache_read === 800)
check("cost details are mapped", Number(generation?.totalCost) > 0)
check("time to first token is derived from completion_start_time", Number(generation?.timeToFirstToken) > 0)
check(
  "error level and status message are mapped",
  failed?.level === "ERROR" && failed?.statusMessage === "Context length exceeded",
)
check("environment is mapped", generation?.environment === "spike")
check(
  "trace name and tags are mapped",
  turn?.traceName === "opencode turn" && JSON.stringify(turn?.tags).includes("spike"),
)
check("observation metadata is mapped", JSON.stringify(generation?.metadata).includes("tool-calls"))

const projects = await fetch(`${host}/api/public/projects`, { headers: { authorization: auth } })
const project = projects.ok ? ((await projects.json()) as { data: Array<{ id: string }> }).data[0] : undefined
check("project id is discoverable from the keys", project?.id !== undefined)
const traceUrl = `${host}/project/${project?.id}/traces/${traceId}`
const page = await fetch(traceUrl, { redirect: "manual" })
check(
  "trace URL answers (200, or a redirect to sign-in)",
  page.status === 200 || (page.status >= 300 && page.status < 400),
)
console.log(`\nTrace URL: ${traceUrl} (HTTP ${page.status})\n`)
checks.forEach(([label, ok]) => console.log(`${ok ? "PASS" : "FAIL"}  ${label}`))
process.exit(checks.every(([, ok]) => ok) ? 0 : 1)
