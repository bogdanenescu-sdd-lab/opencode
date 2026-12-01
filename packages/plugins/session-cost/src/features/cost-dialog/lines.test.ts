import { describe, expect, test } from "bun:test"
import { buildReport } from "../cost-report/domain.js"
import { reportLines } from "./lines.js"

const model = { providerID: "local", id: "mradermacher/Qwen3.8-27B-Fable-5-Coding-Distilled-GGUF" }

describe("reportLines", () => {
  test("lays the report out like Claude Code's /cost", () => {
    const report = buildReport({
      records: [
        {
          kind: "assistant",
          subagent: false,
          model,
          tokens: { input: 4_200, output: 31_200, reasoning: 96_000, cache: { read: 44_000, write: 0 } },
          created: 0,
          finished: 1_182_000,
        },
      ],
      startedAt: 0,
      subagentSessions: 2,
    })
    const lines = reportLines(report, () => ({ name: "Qwen3.8 27B (Q8_0)", context: 216_832 }), 160)
    expect(lines.map((line) => line.text)).toEqual([
      "Total cost:            $0.00, no price known",
      "Total duration (API):  19m 42s",
      "Total duration (wall): 19m 42s",
      "Context now:           48.2k of 217k tokens (22%)",
      "Cache hit rate:        91%",
      "",
      "Usage by model:",
      "  Qwen3.8 27B (Q8_0)",
      "    4.2k input, 31.2k output, 96k reasoning, 44k cache read, 0 cache write  ($0.00, no price known, 1 request)",
      "",
      "Includes 2 subagent sessions.",
    ])
  })

  test("falls back to the model reference and cuts long names in a narrow terminal", () => {
    const report = buildReport({
      records: [{ kind: "assistant", subagent: false, model, created: 0 }],
      startedAt: 0,
      subagentSessions: 0,
    })
    const lines = reportLines(report, () => undefined, 30).map((item) => item.text)
    expect(lines).toContain("  local/mradermacher/Qwen3.…")
    expect(lines).toContain(
      "    0 input, 0 output, 0 reasoning, 0 cache read, 0 cache write  ($0.00, no price known, 1 request)",
    )
  })

  test("says so when nothing has run yet", () => {
    expect(reportLines(buildReport({ records: [], startedAt: 0, subagentSessions: 0 }), () => undefined, 80)).toEqual([
      { text: "No model requests in this session yet.", tone: "muted" },
    ])
  })
})
