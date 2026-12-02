// Measures what the plugin adds per turn inside OpenCode's process: the tracker folding events into a turn, the
// mapping to spans and the JSON body that would be sent. It runs the plugin's own code on synthetic turns, with
// content capture on and prompts, answers and tool output of a few kilobytes, which is the heaviest case.
// Usage: bun docs/e2e/bench.ts [turns]   (default 2000)

import { resourceSpans, turnSpans } from "../../src/features/trace-export/otlp.ts"
import { protect } from "../../src/features/trace-export/content.ts"
import { sharedIds } from "../../src/features/trace-export/adapters.ts"
import { createTracker, type TraceEvent } from "../../src/shared/turns.ts"

const turns = Number(process.argv[2] ?? 2_000)
// Prose with a few things that look like secrets, so redaction has something to do.
const text = `${"The quick brown fox jumps over the lazy dog. ".repeat(80)} api_key=abc123def456 Bearer eyJhbGciOi.eyJzdWIi.sig`
const usage = { input: 3_000, output: 200, reasoning: 0, cacheRead: 0, cacheWrite: 0 }

const eventsOf = (sessionID: string, at: number): TraceEvent[] => [
  { type: "turn.started", sessionID, at },
  { type: "prompt.enqueued", sessionID, at, inboxID: `i${at}`, source: "user", text },
  { type: "prompt.delivered", sessionID, at, inboxID: `i${at}` },
  ...[1, 2, 3].flatMap((step): TraceEvent[] => {
    const messageID = `m${at}-${step}`
    return [
      { type: "step.started", sessionID, at, messageID, agent: "build", provider: "p", model: "m", startedAt: at },
      { type: "step.first-token", sessionID, at, messageID },
      { type: "step.text", sessionID, at, messageID, text },
      { type: "step.streamed", sessionID, at, messageID },
      { type: "tool.input", sessionID, at, messageID, callID: `c${step}`, name: "read" },
      { type: "tool.called", sessionID, at, messageID, callID: `c${step}`, input: text },
      { type: "tool.succeeded", sessionID, at, messageID, callID: `c${step}`, output: text },
      { type: "step.ended", sessionID, at, messageID, finish: "tool-calls", usage, cost: 0 },
    ]
  }),
  { type: "turn.ended", sessionID, at, outcome: "succeeded" },
]

// Content goes through redaction and the size limit before it reaches the tracker, so that is part of the cost.
const protectedText = (value: string) => protect(value, 10_000)

const tracker = createTracker(sharedIds(new Map()))
const heapBefore = (Bun.gc(true), process.memoryUsage().heapUsed)
let events = 0
let bytes = 0
const started = performance.now()
for (let index = 0; index < turns; index++) {
  const sessionID = `ses_${index % 50}`
  for (const event of eventsOf(sessionID, 1_000 + index)) {
    events++
    if ("text" in event) protectedText(event.text)
    if ("input" in event && event.input !== undefined) protectedText(event.input)
    if ("output" in event && event.output !== undefined) protectedText(event.output)
    const finished = tracker.apply(event)
    if (finished === undefined) continue
    const body = JSON.stringify(resourceSpans(turnSpans(finished, { environment: "bench", release: "bench" }), "bench"))
    bytes += body.length
  }
}
const elapsed = performance.now() - started
const heapAfter = (Bun.gc(true), process.memoryUsage().heapUsed)
console.log(`${turns} turns, ${events} events, ${(bytes / 1e6).toFixed(1)} MB of JSON`)
console.log(`${(elapsed / turns).toFixed(3)} ms per turn, ${((elapsed / events) * 1000).toFixed(1)} µs per event`)
console.log(
  `heap growth after ${turns} turns: ${((heapAfter - heapBefore) / 1e6).toFixed(1)} MB (active turns: ${tracker.active()})`,
)
