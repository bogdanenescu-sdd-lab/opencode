// A .tsx file although it has no JSX: the terminal UI supplies solid-js only to .tsx files, and the released plugin has
// no node_modules to find it in.
import { type Accessor, createEffect, createSignal, on, onCleanup } from "solid-js"
import type { Snapshot } from "../../shared/rpc.js"

export interface PanelPorts {
  /** The status of the project in a folder. */
  readonly status: (directory: string) => Promise<Snapshot | null>
  /** Calls the listener with the folder whose project files changed; returns how to stop listening. */
  readonly onChanged: (listener: (directory: string) => void) => () => void
  readonly onReconnect: (listener: () => void) => () => void
  readonly after: (ms: number, run: () => void) => () => void
}

const retryDelayMs = 5_000
const maxRetries = 12

/**
 * The status of the project in `directory`, kept current: read when the folder is known or changes, when the plugin
 * says that folder's files changed, and when the server reconnects. One read runs at a time; a change during a read
 * reads once more after it, so a busy build does not pile up `sdd-harness` processes. While the plugin has not loaded
 * yet the read fails, and it is tried again a few times.
 */
export function createPanelState(ports: PanelPorts, directory: Accessor<string | undefined>) {
  const [snapshot, setSnapshot] = createSignal<Snapshot | null | undefined>(undefined)
  const request = { running: false, again: false, retries: 0, cancel: () => {} }
  const load = () => {
    const folder = directory()
    if (folder === undefined) return
    if (request.running) {
      request.again = true
      return
    }
    request.running = true
    request.cancel()
    const settle = () => {
      request.running = false
      if (!request.again) return
      request.again = false
      load()
    }
    void ports.status(folder).then(
      (next) => {
        request.retries = 0
        // An answer for a folder the panel no longer shows is dropped; the read for the new one follows.
        if (folder === directory()) setSnapshot(next)
        settle()
      },
      () => {
        if (request.retries++ < maxRetries) request.cancel = ports.after(retryDelayMs, load)
        settle()
      },
    )
  }
  onCleanup(ports.onChanged((changed) => changed === directory() && load()))
  onCleanup(ports.onReconnect(load))
  onCleanup(() => request.cancel())
  createEffect(
    on(directory, () => {
      setSnapshot(undefined)
      request.retries = 0
      if (request.running) request.again = true
      else load()
    }),
  )
  return snapshot
}
