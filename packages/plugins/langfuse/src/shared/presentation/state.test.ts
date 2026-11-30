import { describe, expect, test } from "bun:test"
import { createRoot, createSignal, type Accessor } from "solid-js"
import type { Status, Summary } from "../../rpc.js"
import type { ViewPorts } from "./ports.js"
import { createViewState } from "./state.js"

// The ports are the view's boundary to OpenCode and the plugin's RPC, which only exist in a running OpenCode, so the
// tests drive them by hand: answers are released when the test says so, and time moves when the test moves it.
const turn = (overrides: Partial<Summary["totals"]> = {}): Summary["totals"] => ({
  turns: 1,
  steps: 2,
  toolCalls: 1,
  compactions: 0,
  failedTurns: 0,
  interruptedTurns: 0,
  stepErrors: 0,
  toolErrors: 0,
  cost: 0,
  tokens: { input: 100, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  durationMs: 1_000,
  ...overrides,
})
const summary = (sessionID: string, overrides: Partial<Summary> = {}): Summary => ({
  sessionID,
  running: false,
  totals: turn(),
  turns: [],
  since: 0,
  ...overrides,
})
const status = (state: Status["state"] = "connected"): Status => ({
  state,
  host: "http://localhost:3000",
  environment: "opencode",
  captureContent: false,
  delivery: { queuedSpans: 0, sentSpans: 0, droppedSpans: 0, failedSpans: 0, retries: 0 },
})

function fixture() {
  const calls = { summary: [] as string[], status: 0, rate: [] as Array<[string, string, string]> }
  const rated: { answer: Promise<{ ok: boolean; message?: string }> } = { answer: Promise.resolve({ ok: true }) }
  const answers: Array<{ id: string; resolve: (value: Summary | null) => void; reject: (error: Error) => void }> = []
  const state = { clock: 1_000, status: status() }
  const listeners = { changed: new Set<(id: string) => void>(), reconnect: new Set<() => void>() }
  const timers = {
    after: [] as Array<{ ms: number; run: () => void; live: boolean }>,
    every: [] as Array<{ ms: number; run: () => void; live: boolean }>,
  }
  const ports: ViewPorts = {
    summary: (id) =>
      new Promise((resolve, reject) => {
        calls.summary.push(id)
        answers.push({ id, resolve, reject })
      }),
    status: async () => {
      calls.status++
      return state.status
    },
    rate: (id, traceId, rating) => {
      calls.rate.push([id, traceId, rating])
      return rated.answer
    },
    onChanged: (listener) => (listeners.changed.add(listener), () => listeners.changed.delete(listener)),
    onReconnect: (listener) => (listeners.reconnect.add(listener), () => listeners.reconnect.delete(listener)),
    now: () => state.clock,
    every: (ms, run) => {
      const timer = { ms, run, live: true }
      timers.every.push(timer)
      return () => void (timer.live = false)
    },
    after: (ms, run) => {
      // A timer that has fired is done.
      const timer = {
        ms,
        run: () => {
          timer.live = false
          run()
        },
        live: true,
      }
      timers.after.push(timer)
      return () => void (timer.live = false)
    },
  }
  return { ports, calls, answers, state, listeners, timers, rated }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

// Effects run once the root's synchronous part is done, so the view is mounted first and driven afterwards.
const mount = (f: ReturnType<typeof fixture>, id: Accessor<string | undefined> = () => "ses_1") =>
  createRoot((dispose) => ({ view: createViewState(f.ports, id), dispose }))

describe("createViewState", () => {
  test("reads the session's figures and the plugin's status when it opens", async () => {
    const f = fixture()
    const { view, dispose } = mount(f)
    expect(view.summary()).toBeUndefined()
    f.answers[0].resolve(summary("ses_1"))
    await settle()
    expect(view.summary()?.sessionID).toBe("ses_1")
    expect(view.status()?.state).toBe("connected")
    expect(view.unavailable()).toBe(false)
    dispose()
  })

  test("reads again when the plugin says the session changed, and ignores other sessions", async () => {
    const f = fixture()
    const { view, dispose } = mount(f)
    f.answers[0].resolve(summary("ses_1"))
    await settle()
    f.listeners.changed.forEach((listener) => listener("ses_other"))
    expect(f.calls.summary).toEqual(["ses_1"])
    f.listeners.changed.forEach((listener) => listener("ses_1"))
    expect(f.calls.summary).toEqual(["ses_1", "ses_1"])
    f.answers[1].resolve(summary("ses_1", { totals: turn({ turns: 2 }) }))
    await settle()
    expect(view.summary()?.totals.turns).toBe(2)
    dispose()
  })

  test("only the newest answer is used, even when an older one arrives last", async () => {
    const f = fixture()
    const { view, dispose } = mount(f)
    f.listeners.changed.forEach((listener) => listener("ses_1"))
    f.answers[1].resolve(summary("ses_1", { totals: turn({ turns: 5 }) }))
    await settle()
    f.answers[0].resolve(summary("ses_1", { totals: turn({ turns: 1 }) }))
    await settle()
    expect(view.summary()?.totals.turns).toBe(5)
    dispose()
  })

  test("follows the session it is given, forgetting the old one's figures", async () => {
    const f = fixture()
    const [id, setId] = createSignal<string | undefined>("ses_1")
    const { view, dispose } = mount(f, id)
    f.answers[0].resolve(summary("ses_1"))
    await settle()
    expect(view.summary()?.sessionID).toBe("ses_1")
    setId("ses_2")
    expect(view.summary()).toBeUndefined()
    // The answer for the first session arrives late and is dropped.
    f.answers[1].resolve(summary("ses_2", { totals: turn({ turns: 7 }) }))
    await settle()
    expect(view.summary()?.sessionID).toBe("ses_2")
    setId(undefined)
    await settle()
    expect(f.calls.summary).toEqual(["ses_1", "ses_2"])
    dispose()
  })

  test("an answer for a session the view has already left is dropped", async () => {
    const f = fixture()
    const [id, setId] = createSignal<string | undefined>("ses_1")
    const { view, dispose } = mount(f, id)
    setId("ses_2")
    f.answers[0].resolve(summary("ses_1"))
    await settle()
    expect(view.summary()).toBeUndefined()
    f.answers[1].resolve(summary("ses_2"))
    await settle()
    expect(view.summary()?.sessionID).toBe("ses_2")
    dispose()
  })

  test("reads again when the server connection returns", () => {
    const f = fixture()
    const { dispose } = mount(f)
    f.listeners.reconnect.forEach((listener) => listener())
    expect(f.calls.summary).toEqual(["ses_1", "ses_1"])
    dispose()
  })

  test("when the plugin does not answer it says so, and tries again until it does", async () => {
    const f = fixture()
    const { view, dispose } = mount(f)
    f.answers[0].reject(new Error("rpc.unavailable"))
    await settle()
    expect(view.unavailable()).toBe(true)
    expect(f.timers.after).toHaveLength(1)
    expect(f.timers.after[0]?.ms).toBe(5_000)
    f.timers.after[0]?.run()
    f.answers[1].resolve(summary("ses_1"))
    await settle()
    expect(view.unavailable()).toBe(false)
    expect(view.summary()).not.toBeNull()
    dispose()
  })

  test("gives up retrying after a while", async () => {
    const f = fixture()
    const { dispose } = mount(f)
    for (let attempt = 0; attempt < 30; attempt++) {
      const answer = f.answers[attempt]
      if (answer === undefined) break
      answer.reject(new Error("down"))
      await settle()
      f.timers.after.filter((timer) => timer.live).forEach((timer) => timer.run())
    }
    expect(f.calls.summary).toHaveLength(13)
    dispose()
  })

  test("while Langfuse has not answered yet, the status is read again every few seconds", async () => {
    const f = fixture()
    f.state.status = status("connecting")
    const { view, dispose } = mount(f)
    f.answers[0].resolve(summary("ses_1"))
    await settle()
    expect(view.status()?.state).toBe("connecting")
    expect(f.timers.after.at(-1)?.ms).toBe(4_000)
    f.state.status = status("connected")
    f.timers.after.at(-1)?.run()
    f.answers[1].resolve(summary("ses_1"))
    await settle()
    expect(view.status()?.state).toBe("connected")
    expect(f.timers.after.filter((timer) => timer.live)).toHaveLength(0)
    dispose()
  })

  test("a running turn's clock ticks once a second, and stops when it ends", async () => {
    const f = fixture()
    const { view, dispose } = mount(f)
    f.answers[0].resolve(summary("ses_1", { running: true }))
    await settle()
    expect(f.timers.every).toHaveLength(1)
    expect(f.timers.every[0]?.ms).toBe(1_000)
    f.state.clock = 4_000
    f.timers.every[0]?.run()
    expect(view.now()).toBe(4_000)
    f.listeners.changed.forEach((listener) => listener("ses_1"))
    f.answers[1].resolve(summary("ses_1", { running: false }))
    await settle()
    expect(f.timers.every[0]?.live).toBe(false)
    dispose()
  })

  test("closing the view stops listening and cancels what is scheduled", async () => {
    const f = fixture()
    const { dispose } = mount(f)
    f.answers[0].reject(new Error("down"))
    await settle()
    expect(f.timers.after.some((timer) => timer.live)).toBe(true)
    dispose()
    expect(f.listeners.changed.size).toBe(0)
    expect(f.listeners.reconnect.size).toBe(0)
    expect(f.timers.after.every((timer) => !timer.live)).toBe(true)
  })

  test("rating a turn sends it for the open session, then reads the figures again", async () => {
    const f = fixture()
    const { view, dispose } = mount(f)
    f.answers[0].resolve(summary("ses_1"))
    await settle()
    expect(await view.rate("trace-1", "good")).toBeUndefined()
    expect(f.calls.rate).toEqual([["ses_1", "trace-1", "good"]])
    expect(f.calls.summary).toEqual(["ses_1", "ses_1"])
    dispose()
  })

  test("a rating that was refused says why and does not read again", async () => {
    const f = fixture()
    f.rated.answer = Promise.resolve({ ok: false, message: "Langfuse is not connected." })
    const { view, dispose } = mount(f)
    f.answers[0].resolve(summary("ses_1"))
    await settle()
    expect(await view.rate("trace-1", "bad")).toBe("Langfuse is not connected.")
    expect(f.calls.summary).toEqual(["ses_1"])
    dispose()
  })

  test("a plugin that does not answer, and no open session, are told apart from success", async () => {
    const f = fixture()
    f.rated.answer = Promise.reject(new Error("down"))
    const { view, dispose } = mount(f)
    expect(await view.rate("trace-1", "good")).toBe("The Langfuse plugin did not answer.")
    dispose()
    const none = mount(fixture(), () => undefined)
    expect(await none.view.rate("trace-1", "good")).toBe("No session is open.")
    none.dispose()
  })
})
