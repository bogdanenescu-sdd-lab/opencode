import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { evaluatePluginBundle } from "@opencode/plugin/gui/host"
import { Effect } from "effect"
import { createRequire } from "node:module"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { build } from "vite"
import { gui } from "@opencode/plugin/gui/vite"
import { createSummaries } from "../src/features/summary/domain.js"
import { summaryHandlers } from "../src/features/summary/handlers.js"
import type { Status } from "../src/rpc.js"
import type { FinishedTurn, Turn } from "../src/shared/turns.js"

// The bundle is the file OpenCode's desktop app loads, so these tests use that file: it is built here and compared with
// the committed one, evaluated by the app's own checker, and its panel is rendered by the real Solid DOM runtime. The
// host (the session, its server's client, the app's buttons) is the only part replaced: it only exists in the app.
const root = path.resolve(import.meta.dir, "..")
const committed = path.join(root, "gui", "gui-experimental.cjs")
const require = createRequire(import.meta.url)

// Some of these are async modules, which `require` cannot load, so they are imported first and handed over.
const solidWeb = (await import(require.resolve("solid-js/web/dist/web.js"))) as typeof import("solid-js/web")
const provided: Record<string, object> = {
  effect: await import("effect"),
  "@opencode/plugin/gui": await import("@opencode/plugin/gui"),
  "@opencode/plugin/rpc": await import("@opencode/plugin/rpc"),
  "solid-js": await import("solid-js"),
  // Bun resolves solid-js/web to its server build; the app's window uses the DOM one.
  "solid-js/web": solidWeb,
}

beforeAll(() => GlobalRegistrator.register())
afterAll(() => GlobalRegistrator.unregister())

const load = (code: string) =>
  evaluatePluginBundle(code, {
    process: "window",
    require: (name) => {
      const module = provided[name]
      if (module === undefined) throw new Error(`The app does not provide ${name}`)
      return module
    },
  })

describe("the committed bundle", () => {
  test("is what the build makes from the source, so it cannot drift", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "langfuse-gui-"))
    try {
      const output = path.join(directory, "gui-experimental.cjs")
      await build({ root, configFile: false, logLevel: "silent", plugins: gui({ outFile: output }) })
      expect(await readFile(output, "utf8")).toBe(await readFile(committed, "utf8"))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }, 60_000)

  test("asks only for modules the app provides", async () => {
    const code = await readFile(committed, "utf8")
    const required = [...code.matchAll(/require\("([^"]+)"\)/g)].map((match) => match[1] ?? "")
    expect(required.length).toBeGreaterThan(0)
    expect(required.filter((name) => provided[name] === undefined)).toEqual([])
  })

  test("is accepted by the app's own bundle checker, with a window setup and no main", async () => {
    const bundle = load(await readFile(committed, "utf8"))
    expect(typeof bundle.setup).toBe("function")
    expect(bundle.main).toBeUndefined()
  })
})

// A stand-in for the app's host: it records what the plugin contributes and answers its RPC from the plugin's own
// handlers, so the panel is fed exactly what the server part makes.
const session = { id: "ses_1", directory: "/work/project" }
const start = Date.UTC(2026, 10, 30, 7, 5, 9)
const status: Status = {
  state: "connected",
  version: "4.88.0",
  projectId: "p1",
  projectName: "OpenCode",
  host: "http://localhost:3000",
  environment: "opencode",
  captureContent: false,
  delivery: { queuedSpans: 0, sentSpans: 40, droppedSpans: 0, failedSpans: 0, retries: 0 },
}
const usage = { input: 2_500, output: 52, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
const finished = (overrides: Partial<FinishedTurn> = {}): FinishedTurn => ({
  traceId: "trace-1",
  rootId: "r",
  sessionID: "ses_1",
  startedAt: start,
  endedAt: start + 4_240,
  outcome: "succeeded",
  steps: [
    {
      id: "s1",
      messageID: "m1",
      index: 1,
      agent: "build",
      provider: "lmstudio",
      model: "example-model",
      startedAt: start,
      firstTokenAt: start + 100,
      streamedAt: start + 800,
      endedAt: start + 900,
      finish: "stop",
      usage,
      cost: 0,
      tools: [{ id: "t1", callID: "c1", name: "read", startedAt: start + 10, endedAt: start + 20, status: "ok" }],
    },
  ],
  dropped: 0,
  prompts: [],
  pending: [],
  contentChars: 0,
  compactions: [],
  ...overrides,
})

function host() {
  const summaries = createSummaries(start - 60_000)
  const active = new Map<string, Turn>()
  const state = { status, links: true, rateFailure: undefined as string | undefined }
  const ratings = new Map<string, "good" | "bad">()
  const rated: Array<[string, string]> = []
  const handlers = summaryHandlers({
    summary: summaries.get,
    active: (id) => active.get(id),
    history: () => Effect.succeed(undefined),
    rate: (traceId, rating) => {
      if (state.rateFailure !== undefined) return Effect.succeed(state.rateFailure)
      rated.push([traceId, rating])
      ratings.set(traceId, rating)
      return Effect.succeed(undefined)
    },
    ratingOf: (traceId) => ratings.get(traceId),
    connection: () => ({ state: "connected" as const, version: "4.88.0", projectId: "p1", projectName: "OpenCode" }),
    settings: { host: "http://localhost:3000", environment: "opencode", captureContent: false },
    delivery: () => state.status.delivery,
    links: () =>
      state.links
        ? {
            trace: (id) => `http://localhost:3000/project/p1/traces/${id}`,
            session: (id) => `http://localhost:3000/project/p1/sessions/${id}`,
          }
        : undefined,
    now: () => start + 10_000,
  })
  const listeners = new Set<(event: { data: { sessionID: string } }) => void>()
  const client = {
    rpc: () => ({
      summary: (input: { sessionID: string }) => Effect.runPromise(handlers.summary(input)),
      status: () => Effect.runPromise(handlers.status()),
      rate: (input: { sessionID: string; traceId: string; rating: "good" | "bad" }) =>
        Effect.runPromise(handlers.rate(input)),
      events: {
        on: (_name: string, listener: (event: { data: { sessionID: string } }) => void) => (
          listeners.add(listener),
          () => listeners.delete(listener)
        ),
      },
    }),
  }
  const opened: string[] = []
  const button = (props: { children: unknown; onClick?: () => void }) => {
    const element = document.createElement("button")
    element.textContent = String(props.children)
    element.addEventListener("click", () => props.onClick?.())
    return element
  }
  const frame = (props: { children?: unknown }) => {
    const element = document.createElement("div")
    element.append(...[props.children].flat().filter((child): child is Node => child instanceof Node))
    return element
  }
  const added: Array<{ token: { id: string }; item: unknown }> = []
  const ctx = {
    add: (token: { id: string }, item: unknown) => void added.push({ token, item }),
    ui: {
      Button: button,
      SettingsLayout: (props: { title: string; description?: string; actions?: unknown; children?: unknown }) => {
        const element = document.createElement("div")
        element.setAttribute("data-page", props.title)
        element.append(
          ...[props.actions, props.children].flat().filter((child): child is Node => child instanceof Node),
        )
        return element
      },
      SettingsSection: frame,
      SettingsRow: (props: { title: string; children?: unknown }) => {
        const element = document.createElement("div")
        element.setAttribute("data-row", props.title)
        element.append(
          ...[props.children].flat().filter((child): child is Node => child instanceof Node),
          typeof props.children === "string" ? props.children : "",
        )
        return element
      },
    },
    system: { openExternal: (url: string) => void opened.push(url) },
    sessions: { current: () => ({ ...session, server: { id: "local", client } }) },
  }
  const record = (turn: FinishedTurn) => {
    summaries.record(turn)
    listeners.forEach((listener) => listener({ data: { sessionID: turn.sessionID } }))
  }
  return { ctx, added, opened, rated, record, state, summaries, listeners, server: { id: "local", client } }
}

const settle = async (condition: () => boolean) => {
  const deadline = Date.now() + 5_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition not met within 5s")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function mount() {
  const fake = host()
  const bundle = load(await readFile(committed, "utf8"))
  // The plugin's setup runs once, as the app runs it, and contributes through ctx.add.
  bundle.setup?.(fake.ctx as never)
  const panel = fake.added.find((entry) => entry.token.id === "panel")?.item as {
    id: string
    region: string
    list: () => Array<{ id: string; title: string; pinned?: boolean }>
    render: (props: unknown) => Node
  }
  const props = { tab: panel.list()[0], session: { ...session, server: fake.server }, screen: {} }
  const container = document.createElement("div")
  document.body.append(container)
  // The app mounts what a panel returns with Solid's own render, which also owns the panel's reactive lifetime.
  const stop = solidWeb.render(() => panel.render(props) as never, container)
  return {
    ...fake,
    panel,
    container,
    dispose: () => {
      stop()
      container.remove()
    },
  }
}

describe("the panel in the app's window", () => {
  test("setup contributes one pinned side tab, a settings page and the stylesheet", async () => {
    const fake = host()
    load(await readFile(committed, "utf8")).setup?.(fake.ctx as never)
    expect(fake.added.map((entry) => entry.token.id).sort()).toEqual(["panel", "settings-page", "style"])
    const panel = fake.added.find((entry) => entry.token.id === "panel")?.item as {
      id: string
      region: string
      list: () => unknown[]
    }
    expect(panel).toMatchObject({ id: "langfuse", region: "side" })
    // The same tab object every time, so the app never remounts it.
    expect(panel.list()[0]).toBe(panel.list()[0])
    expect(panel.list()[0]).toMatchObject({ id: "langfuse", title: "Langfuse", pinned: true })
    expect(fake.added.find((entry) => entry.token.id === "style")?.item).toContain("--v2-state-fg-danger")
  })

  test("shows the session's figures, as the plugin's own handlers report them", async () => {
    const view = await mount()
    view.summaries.record(finished())
    view.record(finished({ traceId: "trace-2", startedAt: start + 10_000, endedAt: start + 12_000 }))
    await settle(() => (view.container.textContent ?? "").includes("connected, Langfuse 4.88.0"))
    const text = view.container.textContent ?? ""
    expect(text).toContain("Langfuse")
    expect(text).toContain("http://localhost:3000 · project OpenCode · environment opencode")
    expect(text).toContain("sent 40 · queued 0 · dropped 0 · refused 0")
    expect(text).toContain("2 turns · 2 model calls · 2 tool calls")
    expect(text).toContain("5k in · 104 out")
    expect(text).toContain("1 call · 1 tool · 2.6k tokens · example-model")
    expect(view.container.querySelectorAll('[data-slot="langfuse-turn"]')).toHaveLength(2)
    expect(view.container.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Succeeded")
    view.dispose()
  })

  test("the open buttons send the app to the turn and to the session in Langfuse", async () => {
    const view = await mount()
    view.record(finished())
    await settle(() => view.container.querySelectorAll("button").length === 4)
    const buttons = [...view.container.querySelectorAll("button")]
    expect(buttons.map((button) => button.textContent)).toEqual(["Good", "Bad", "Open", "Open session in Langfuse"])
    buttons[2]?.dispatchEvent(new Event("click"))
    buttons[3]?.dispatchEvent(new Event("click"))
    expect(view.opened).toEqual([
      "http://localhost:3000/project/p1/traces/trace-1",
      "http://localhost:3000/project/p1/sessions/ses_1",
    ])
    view.dispose()
  })

  test("rating a turn goes to the plugin on the session's server, and the panel then shows the rating", async () => {
    const view = await mount()
    view.record(finished())
    await settle(() => view.container.querySelectorAll("button").length === 4)
    view.container.querySelectorAll("button")[0]?.dispatchEvent(new Event("click"))
    await settle(() => view.container.querySelectorAll("button")[0]?.textContent === "Good ✓")
    expect(view.rated).toEqual([["trace-1", "good"]])
    expect(view.container.querySelectorAll("button")[1]?.textContent).toBe("Bad")
    view.dispose()
  })

  test("says when a rating did not go through, and a running turn cannot be rated", async () => {
    const view = await mount()
    view.record(finished())
    await settle(() => view.container.querySelectorAll("button").length === 4)
    view.state.rateFailure = "Langfuse is not connected, so the rating was not sent."
    view.container.querySelectorAll("button")[1]?.dispatchEvent(new Event("click"))
    await settle(() => view.container.querySelector('[role="alert"]') !== null)
    expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
      "Langfuse is not connected, so the rating was not sent.",
    )
    expect(view.rated).toEqual([])
    view.dispose()
  })

  test("follows the session live: a new turn appears when the plugin says it changed", async () => {
    const view = await mount()
    view.record(finished())
    await settle(() => view.container.querySelectorAll('[data-slot="langfuse-turn"]').length === 1)
    view.record(finished({ traceId: "trace-9", outcome: "failed", startedAt: start + 20_000, endedAt: start + 21_000 }))
    await settle(() => view.container.querySelectorAll('[data-slot="langfuse-turn"]').length === 2)
    const marks = [...view.container.querySelectorAll('[data-slot="langfuse-turn"] [role="img"]')].map((mark) => [
      mark.textContent,
      mark.getAttribute("aria-label"),
      mark.getAttribute("data-tone"),
    ])
    expect(marks).toEqual([
      ["✗", "Failed", "error"],
      ["✓", "Succeeded", "ok"],
    ])
    expect(view.container.querySelector('[data-tone="error"]')).not.toBeNull()
    view.dispose()
  })

  test("says what is going on before the plugin has answered and when the session has no turns", async () => {
    const view = await mount()
    expect(view.container.textContent).toContain("Loading Langfuse figures…")
    await settle(() => (view.container.textContent ?? "").includes("No turns have been recorded for this session yet."))
    expect(view.container.querySelectorAll("button")).toHaveLength(0)
    view.dispose()
  })

  test("has no buttons to open anything until Langfuse has said which project it is", async () => {
    const view = await mount()
    view.state.links = false
    view.record(finished())
    await settle(() => view.container.querySelectorAll('[data-slot="langfuse-turn"]').length === 1)
    expect([...view.container.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Good", "Bad"])
    view.dispose()
  })

  test("stops listening when the panel goes away", async () => {
    const view = await mount()
    await settle(() => view.listeners.size === 1)
    view.dispose()
    expect(view.listeners.size).toBe(0)
  })
})
