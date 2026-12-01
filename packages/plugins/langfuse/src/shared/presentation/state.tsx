// A .tsx file although it has no JSX: the terminal UI supplies solid-js only to .tsx files, and the released plugin has
// no node_modules to find it in.
import { createEffect, createSignal, on, onCleanup, type Accessor } from "solid-js"
import type { Status, Summary } from "../../rpc.js"
import type { ViewPorts } from "./ports.js"

export interface ViewState {
  /** `undefined` until the first answer, `null` when the plugin has not seen the session. */
  readonly summary: Accessor<Summary | null | undefined>
  readonly status: Accessor<Status | undefined>
  /** True when the plugin did not answer, for instance while the server is still loading it. */
  readonly unavailable: Accessor<boolean>
  /** Rates a turn, then reads the figures again so the rating shows. Resolves with what went wrong, if anything. */
  readonly rate: (traceId: string, rating: "good" | "bad") => Promise<string | undefined>
  /** The current time, kept up to date once a second while a turn is running so its duration counts up. */
  readonly now: Accessor<number>
}

const retryDelayMs = 5_000
const maxRetries = 12
// Until the plugin has connected to Langfuse, its status is read again every few seconds.
const statusDelayMs = 4_000

/**
 * The figures for one session, kept current: read when the session changes or the server reconnects, and again when
 * the plugin says they moved. Two answers can arrive out of order, so only the newest request's answer is used.
 */
export function createViewState(ports: ViewPorts, sessionID: Accessor<string | undefined>): ViewState {
  const [summary, setSummary] = createSignal<Summary | null | undefined>(undefined)
  const [status, setStatus] = createSignal<Status>()
  const [unavailable, setUnavailable] = createSignal(false)
  const [now, setNow] = createSignal(ports.now())
  const request = { latest: 0, retries: 0 }
  const timers = new Set<() => void>()

  const later = (ms: number, run: () => void) => {
    const cancel = ports.after(ms, () => {
      timers.delete(cancel)
      run()
    })
    timers.add(cancel)
  }
  const cancelTimers = () => {
    timers.forEach((cancel) => cancel())
    timers.clear()
  }

  const load = (id: string) => {
    const current = ++request.latest
    const isCurrent = () => current === request.latest && sessionID() === id
    void Promise.all([ports.summary(id), ports.status(id)]).then(
      ([nextSummary, nextStatus]) => {
        if (!isCurrent()) return
        request.retries = 0
        setUnavailable(false)
        setSummary(nextSummary)
        setStatus(nextStatus)
        if (nextStatus.state === "connecting" || nextStatus.state === "unreachable")
          later(statusDelayMs, () => isCurrent() && load(id))
      },
      () => {
        if (!isCurrent()) return
        setUnavailable(true)
        if (request.retries++ < maxRetries) later(retryDelayMs, () => isCurrent() && load(id))
      },
    )
  }

  onCleanup(
    ports.onChanged((changed) => {
      const id = sessionID()
      if (id !== undefined && changed === id) load(id)
    }),
  )
  onCleanup(
    ports.onReconnect(() => {
      const id = sessionID()
      if (id !== undefined) load(id)
    }),
  )
  createEffect(
    on(sessionID, (id) => {
      cancelTimers()
      request.latest++
      request.retries = 0
      setSummary(undefined)
      if (id !== undefined) load(id)
    }),
  )
  createEffect(() => {
    if (summary()?.running !== true) return
    setNow(ports.now())
    onCleanup(ports.every(1_000, () => setNow(ports.now())))
  })
  onCleanup(cancelTimers)

  const rate = async (traceId: string, rating: "good" | "bad") => {
    const id = sessionID()
    if (id === undefined) return "No session is open."
    const answer = await ports.rate(id, traceId, rating).catch(() => ({
      ok: false,
      message: "The Langfuse plugin did not answer.",
    }))
    if (answer.ok) load(id)
    return answer.ok ? undefined : (answer.message ?? "The rating was not stored.")
  }

  return { summary, status, unavailable, rate, now }
}
