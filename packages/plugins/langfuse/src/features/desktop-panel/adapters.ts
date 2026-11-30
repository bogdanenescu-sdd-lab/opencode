import type { MountedSession } from "@opencode/plugin/gui"
import { Definition } from "../../rpc.js"
import type { ViewPorts } from "../../shared/presentation/ports.js"

/**
 * Adapter: the view's ports, backed by the session's own server. The plugin runs in that server's location, so a
 * session on another machine reaches that machine's plugin, or none, and the view says it is unavailable.
 */
export function guiPorts(session: () => Pick<MountedSession, "directory" | "server"> | undefined): ViewPorts {
  const rpc = () => {
    const current = session()
    if (current === undefined) throw new Error("No session is open")
    return {
      client: current.server.client.rpc(Definition),
      options: current.directory === undefined ? undefined : { location: { directory: current.directory } },
    }
  }
  return {
    summary: async (sessionID) => {
      const { client, options } = rpc()
      return client.summary({ sessionID }, options)
    },
    status: async () => {
      const { client, options } = rpc()
      return client.status({}, options)
    },
    rate: async (sessionID, traceId, rating) => {
      const { client, options } = rpc()
      return client.rate({ sessionID, traceId, rating }, options)
    },
    onChanged: (listener) => rpc().client.events.on("changed", (event) => listener(event.data.sessionID)),
    // The window has no event for the server connection, so it relies on the plugin's events and its own retries.
    onReconnect: () => () => {},
    now: Date.now,
    every: (ms, run) => {
      const timer = setInterval(run, ms)
      return () => clearInterval(timer)
    },
    after: (ms, run) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    },
  }
}
