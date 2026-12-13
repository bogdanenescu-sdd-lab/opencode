// The Langfuse panel in OpenCode Desktop: a side-panel tab with the session's Langfuse figures and its latest turns,
// and a settings page with the connection and delivery. Everything it shows comes from the Langfuse plugin's RPC
// (src/rpc.ts) on the session's own server, so a session on another machine shows that machine's plugin. What each
// line says is decided by model.js; this file only fetches, places and wires buttons.

const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const model = require("./model.js")

const RPC = "opencode.langfuse"

/** @type {Record<string, SemanticToken>} */
const toneColor = { ok: "status-success", warning: "status-warning", error: "status-danger", muted: "text-weak" }

module.exports = plugin.defineWindow((ctx) => {
  const Sessions = ctx.GetService("Sessions")
  const Server = ctx.GetService("Server")
  const System = ctx.GetService("System")
  const Toast = ctx.GetService("Toast")
  const I18n = ctx.GetService("I18n")
  const changed = ctx.CreateSignal()

  /**
   * What the plugin last answered for one session on one server. `loading` while a read is out, so a render
   * never starts a second one.
   * @typedef {{ summary?: LangfuseSummary | null, status?: LangfuseStatus, unavailable: boolean, loading: boolean }} Entry
   */
  /** @type {Map<string, Entry>} */
  const entries = new Map()
  let ticking = false

  /** The session's server and folder, which the plugin's RPC is scoped to. @param {string} sessionId */
  function target(sessionId) {
    const session = Sessions.Get(sessionId)
    return session === null || session === undefined
      ? undefined
      : { server: session.serverId, directory: session.directory }
  }

  /** @param {string} method @param {any} input @param {{ server: string, directory: string }} where */
  async function call(method, input, where) {
    const response = await Server.RpcAsync(RPC, method, input, { server: where.server, directory: where.directory })
    // The server answers `{ output }`; anything else means the plugin isn't loaded there, or failed.
    if (!response.ok || response.json === null || typeof response.json !== "object") return { ok: false }
    return { ok: true, output: response.json.output }
  }

  /** Reads the session's figures and the connection again, then redraws. @param {string} sessionId */
  async function load(sessionId) {
    const where = target(sessionId)
    if (where === undefined) return
    const key = `${where.server}|${sessionId}`
    const entry = entries.get(key) || { unavailable: false, loading: false }
    entry.loading = true
    entries.set(key, entry)
    const [summary, status] = await Promise.all([
      call("summary", { sessionID: sessionId }, where),
      call("status", {}, where),
    ])
    entry.loading = false
    entry.unavailable = !summary.ok || !status.ok
    if (summary.ok) entry.summary = summary.output
    if (status.ok) entry.status = status.output
    changed.Fire()
  }

  /** @param {string} sessionId @param {string} traceId @param {"good" | "bad"} rating */
  async function rate(sessionId, traceId, rating) {
    const where = target(sessionId)
    if (where === undefined) return
    const answer = await call("rate", { sessionID: sessionId, traceId, rating }, where)
    const output = answer.ok ? answer.output : undefined
    if (output !== undefined && output.ok === true) Toast.Success(rating === "good" ? "Rated good" : "Rated bad")
    else
      Toast.Error("Rating not saved", output !== undefined && output.message !== undefined ? output.message : undefined)
    await load(sessionId)
  }

  // The plugin says when a session's figures moved, on whichever server it runs.
  Server.OnEvent(`rpc.${RPC}.changed`, { server: "*" }).Connect((event) => {
    const sessionId = event.data === null || typeof event.data !== "object" ? undefined : event.data.sessionID
    if (typeof sessionId === "string" && entries.has(`${event.serverId}|${sessionId}`)) void load(sessionId)
  })
  // Changes published while the connection was down were missed.
  Server.Connected.Connect((up) => {
    if (!up) return
    for (const key of entries.keys()) void load(key.slice(key.indexOf("|") + 1))
  })

  /** A running turn's time grows: redraw once a second while one is on screen. */
  function tickWhileRunning() {
    if (ticking) return
    ticking = true
    task.delay(1, () => {
      ticking = false
      changed.Fire()
    })
  }

  /** @param {string} text @param {string} tone @param {number} [size] */
  function line(text, tone, size) {
    return ui.text(text, { size: size === undefined ? 12 : size, color: toneColor[tone] || "text-weak", wrap: true })
  }

  ctx.AddPanel({
    id: "langfuse",
    title: "Langfuse",
    description: "The session's Langfuse cost, tokens and latency, and its latest turns",
    icon: "window-analytics",
    order: 60,
    render: (view, props) => {
      const sid = props.sessionId
      if (sid === "")
        return ui.text("Open a session to see its Langfuse figures.", { size: 13, color: "text-weak", pad: 16 })
      const where = target(sid)
      const entry = where === undefined ? undefined : entries.get(`${where.server}|${sid}`)
      if (where !== undefined && entry === undefined) void load(sid)
      const now = System.Now()
      const panel = model.panelModel({
        summary: entry === undefined ? undefined : entry.summary,
        status: entry === undefined ? undefined : entry.status,
        unavailable: entry !== undefined && entry.unavailable,
        now,
      })
      const running = panel.turns.some((turn) => !turn.canRate)
      if (running) tickWhileRunning()
      const version = `${sid}:${changed.Version()}:${running ? Math.floor(now / 1000) : 0}`
      return view.Memo("langfuse-panel", version, () => body(view, sid, panel))
    },
  })

  /** @param {View} view @param {string} sid @param {any} panel */
  function body(view, sid, panel) {
    if (panel.state === "loading")
      return ui.text("Asking the Langfuse plugin…", { size: 13, color: "text-weak", pad: 16 })
    if (panel.state === "unavailable")
      return ui.col({ w: "full", pad: 16, gap: 8 }, [
        ui.text("The Langfuse plugin isn't answering on this session's server.", {
          size: 13,
          color: "text-weak",
          wrap: true,
        }),
        ui.button({
          key: "langfuse-retry",
          text: "Try again",
          variant: "neutral",
          size: "small",
          onPress: view.Handler(() => void load(sid)),
        }),
      ])
    /** @type {UiNode[]} */
    const header = [
      line(panel.connection.text, panel.connection.tone, 13),
      ui.text(panel.detail, { size: 12, color: "text-weak", wrap: true }),
    ]
    if (panel.message !== undefined) header.push(line(panel.message, "muted"))
    header.push(ui.text(`Delivery: ${panel.delivery}`, { size: 12, color: "text-weak", wrap: true }))
    if (panel.problem !== undefined) header.push(line(panel.problem.text, panel.problem.tone))

    /** @type {UiNode[]} */
    const sections = [
      ui.col({ w: "full", pad: 12, gap: 4, radius: 6, fill: "surface-1", border: "border-weak" }, header),
    ]
    if (panel.totals !== undefined) {
      const totals = panel.totals
      const since = I18n.Date(totals.coverage.since, totals.coverage.source === "history" ? "monthDayYearTime" : "time")
      /** @type {UiNode[]} */
      const lines = [
        ui.text(totals.headline, { size: 13, weight: "medium", color: "text-strong", wrap: true }),
        ui.text(totals.tokens, { size: 12, color: "text-base", wrap: true }),
        ui.text(totals.timing, { size: 12, color: "text-base", wrap: true }),
      ]
      if (totals.errors !== undefined) lines.push(line(totals.errors, "error"))
      lines.push(
        ui.text(
          totals.coverage.source === "history"
            ? `Read back from Langfuse, not live: turns since ${since}.`
            : `Counting started ${since}; earlier turns are not included.`,
          { size: 11, color: "text-weaker", wrap: true },
        ),
      )
      sections.push(ui.col({ w: "full", gap: 4 }, lines))
    }
    if (panel.sessionUrl !== undefined) {
      const url = panel.sessionUrl
      sections.push(
        ui.button({
          key: "langfuse-open-session",
          text: "Open session in Langfuse",
          variant: "outline",
          size: "small",
          onPress: view.Handler(() => System.OpenExternal(url)),
        }),
      )
    }
    if (panel.empty !== undefined) sections.push(ui.text(panel.empty, { size: 12, color: "text-weak", wrap: true }))
    for (const turn of panel.turns) sections.push(turnRow(view, sid, turn))
    return ui.col({ w: "full", h: "full", scrollY: true, fill: "bg-base", pad: 16, gap: 12 }, sections)
  }

  /** @param {View} view @param {string} sid @param {any} turn */
  function turnRow(view, sid, turn) {
    /** @type {UiNode[]} */
    const actions = []
    if (turn.canRate) {
      for (const rating of /** @type {("good" | "bad")[]} */ (["good", "bad"])) {
        const chosen = turn.rating === rating
        actions.push(
          ui.button({
            key: `langfuse-${rating}-${turn.key}`,
            text: `${rating === "good" ? "Good" : "Bad"}${chosen ? " ✓" : ""}`,
            variant: chosen ? "primary" : "ghost",
            size: "small",
            onPress: view.Handler(() => void rate(sid, turn.traceId, rating)),
          }),
        )
      }
    }
    if (turn.url !== undefined) {
      const url = turn.url
      actions.push(
        ui.button({
          key: `langfuse-open-${turn.key}`,
          text: "Open",
          variant: "ghost",
          size: "small",
          onPress: view.Handler(() => System.OpenExternal(url)),
        }),
      )
    }
    return ui.col({ key: `langfuse-turn-${turn.key}`, w: "full", pad: 8, gap: 2, radius: 4, border: "border-weak" }, [
      ui.row({ w: "full", gap: 8, align: "center" }, [
        ui.text(turn.mark, { size: 13, color: toneColor[turn.tone], label: turn.outcome }),
        ui.text(I18n.Date(turn.startedAt, "time"), { size: 12, mono: true, color: "text-base" }),
        ui.text(turn.took, { size: 12, color: "text-weak" }),
      ]),
      ui.text(turn.facts, { size: 12, color: "text-base", wrap: true }),
      ui.text(turn.models, { size: 11, color: "text-weak", truncate: true }),
      ui.row({ gap: 4 }, actions),
    ])
  }

  ctx.AddSettingsPage({
    id: "langfuse",
    title: "Langfuse",
    description: "Where the Langfuse plugin sends traces, and how delivery is going",
    icon: "window-analytics",
    render: (view) => {
      const routed = Sessions.Routed()
      const sid = routed === null || routed === undefined ? "" : routed.id
      const where = sid === "" ? undefined : target(sid)
      const entry = where === undefined ? undefined : entries.get(`${where.server}|${sid}`)
      if (sid !== "" && entry === undefined) void load(sid)
      const rows = model.settingsRows(entry === undefined ? undefined : entry.status)
      return view.Memo("langfuse-settings", `${sid}:${changed.Version()}`, () => {
        if (sid === "")
          return ui.text("Open a session to see the Langfuse plugin of its server.", { size: 13, color: "text-weak" })
        if (rows.length === 0) return ui.text("Asking the Langfuse plugin…", { size: 13, color: "text-weak" })
        return ui.col(
          { w: "full", gap: 10 },
          rows.map((row) =>
            ui.row({ key: `langfuse-setting-${row.key}`, w: "full", gap: 12 }, [
              ui.text(row.title, { size: 13, color: "text-weak", w: 160 }),
              ui.text(row.value, {
                size: 13,
                color: toneColor[row.tone] === "text-weak" ? "text-base" : toneColor[row.tone],
                wrap: true,
                shrink: true,
              }),
            ]),
          ),
        )
      })
    },
  })
})
