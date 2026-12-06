import { RGBA, type CapturedFrame } from "@opentui/core"
import { testRender, type JSX } from "@opentui/solid"
import type { Status, Summary, TurnRow } from "../src/rpc.js"
import type { Palette } from "../src/features/terminal-view/palette.js"
import type { ViewState } from "../src/shared/presentation/state.js"

export const palette: Palette = {
  base: RGBA.fromHex("#ffffff"),
  muted: RGBA.fromHex("#888888"),
  ok: RGBA.fromHex("#00cc00"),
  warning: RGBA.fromHex("#ddaa00"),
  error: RGBA.fromHex("#ee3333"),
}

export const tokens = (input: number, output: number) => ({ input, output, reasoning: 0, cacheRead: 0, cacheWrite: 0 })

export const turnRow = (overrides: Partial<TurnRow> = {}): TurnRow => ({
  traceId: "trace-1",
  startedAt: Date.UTC(2026, 10, 30, 7, 5, 9),
  endedAt: Date.UTC(2026, 10, 30, 7, 5, 13),
  outcome: "succeeded",
  durationMs: 4_240,
  agent: "build",
  models: ["example-model"],
  steps: 2,
  toolCalls: 1,
  errors: 0,
  cost: 0,
  tokens: tokens(2_500, 52),
  subagent: false,
  url: "http://localhost:3000/project/p1/traces/trace-1",
  ...overrides,
})

export const summaryOf = (overrides: Partial<Summary> = {}): Summary => ({
  sessionID: "ses_1",
  running: false,
  totals: {
    turns: 5,
    steps: 12,
    toolCalls: 9,
    compactions: 0,
    failedTurns: 0,
    interruptedTurns: 0,
    stepErrors: 0,
    toolErrors: 0,
    cost: 0,
    tokens: tokens(12_400, 1_100),
    durationMs: 80_000,
  },
  averageFirstTokenMs: 120,
  averageStepMs: 850,
  turns: [turnRow()],
  url: "http://localhost:3000/project/p1/sessions/ses_1",
  since: Date.UTC(2026, 10, 30, 7, 0, 0),
  ...overrides,
})

export const statusOf = (overrides: Partial<Status> = {}): Status => ({
  state: "connected",
  version: "4.88.0",
  projectId: "p1",
  projectName: "OpenCode",
  host: "http://localhost:3000",
  environment: "opencode",
  captureContent: false,
  delivery: { queuedSpans: 0, sentSpans: 40, droppedSpans: 0, failedSpans: 0, retries: 0 },
  ...overrides,
})

export const viewOf = (input: {
  readonly summary?: Summary | null
  readonly status?: Status
  readonly unavailable?: boolean
  readonly now?: number
}): ViewState => ({
  summary: () => input.summary,
  status: () => input.status,
  unavailable: () => input.unavailable ?? false,
  rate: async () => undefined,
  now: () => input.now ?? 0,
})

/** Renders a view at a fixed size and reads the frame back as lines and as coloured spans. */
export async function draw(node: () => JSX.Element, size: { readonly width: number; readonly height: number }) {
  const app = await testRender(node, size)
  try {
    await app.renderOnce()
    return {
      lines: app
        .captureCharFrame()
        .split("\n")
        .map((line) => line.trimEnd()),
      spans: app.captureSpans(),
    }
  } finally {
    app.renderer.destroy()
  }
}

/** The colour a piece of text was drawn in. */
export function colorOf(frame: CapturedFrame, text: string) {
  const span = frame.lines.flatMap((line) => line.spans).find((item) => item.text.includes(text))
  return span?.fg.toInts()
}
export const rgb = (color: RGBA) => color.toInts()
