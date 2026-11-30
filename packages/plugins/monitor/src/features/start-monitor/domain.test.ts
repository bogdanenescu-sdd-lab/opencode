import { describe, expect, test } from "bun:test"
import { compileRules, formatEvent, initial, limits, scan, type Rules } from "./domain.js"

const rules = (input: Partial<Rules> = {}): Rules => ({
  pattern: /error/i,
  maxEvents: 10,
  timeoutSeconds: 60,
  ...input,
})

describe("compileRules", () => {
  test("rejects invalid regular expressions", () => {
    expect(compileRules({ pattern: "(" })).toEqual({ ok: false, message: "Invalid pattern: (" })
    expect(compileRules({ pattern: "ok", until: "[" })).toEqual({ ok: false, message: "Invalid until: [" })
  })

  test("applies defaults and clamps limits", () => {
    const compiled = compileRules({ pattern: "ok", maxEvents: 500, timeoutSeconds: 0 })
    expect(compiled.ok && compiled.rules.maxEvents).toBe(limits.maxEvents)
    expect(compiled.ok && compiled.rules.timeoutSeconds).toBe(1)
    const defaults = compileRules({ pattern: "ok" })
    expect(defaults.ok && defaults.rules.maxEvents).toBe(limits.defaultMaxEvents)
    expect(defaults.ok && defaults.rules.timeoutSeconds).toBe(limits.defaultTimeoutSeconds)
  })
})

describe("scan", () => {
  test("reports matching complete lines and carries the unfinished one", () => {
    const first = scan(initial, "ok\nError: one\nError: tw", rules(), false)
    expect(first.matched).toEqual(["Error: one"])
    expect(first.progress).toEqual({ carry: "Error: tw", events: 1 })
    const second = scan(first.progress, "o\nfine\n", rules(), false)
    expect(second.matched).toEqual(["Error: two"])
    expect(second.progress.events).toBe(2)
  })

  test("a read with no matches is not an event", () => {
    expect(scan(initial, "fine\nstill fine\n", rules(), false).progress.events).toBe(0)
  })

  test("the final read flushes the unfinished line", () => {
    expect(scan({ carry: "error at the end", events: 0 }, "", rules(), true).matched).toEqual(["error at the end"])
  })

  test("until stops the monitor, reports its line and drops what follows", () => {
    const scanned = scan(initial, "error a\nready on :3000\nerror b\n", rules({ until: /ready/ }), false)
    expect(scanned.matched).toEqual(["error a", "ready on :3000"])
    expect(scanned.stop).toBe("until")
  })

  test("stops after maxEvents reports", () => {
    expect(scan({ carry: "", events: 1 }, "error\n", rules({ maxEvents: 2 }), false).stop).toBe("max-events")
  })

  test("splits carriage-return progress output into lines", () => {
    expect(scan(initial, "10%\r50%\rerror\r\n", rules(), false).matched).toEqual(["error"])
  })
})

describe("formatEvent", () => {
  test("caps the lines shown and notes why the monitor stopped", () => {
    const lines = Array.from({ length: limits.linesPerEvent + 3 }, (_, index) => `error ${index}`)
    const text = formatEvent({
      monitorID: "mon_1",
      shellID: "sh_1",
      pattern: "error",
      lines,
      stop: "max-events",
      maxEvents: 4,
    })
    expect(text).toContain('<monitor id="mon_1" shell="sh_1">')
    expect(text).toContain(`${lines.length} new line(s) matching /error/:`)
    expect(text).toContain(`error ${limits.linesPerEvent - 1}`)
    expect(text).not.toContain(`error ${limits.linesPerEvent}\n`)
    expect(text).toContain("(3 more matching lines not shown)")
    expect(text).toContain("stopped after 4 events")
  })
})
