import type { Plugin } from "@opencode/plugin/tui"
import { Definition } from "../../rpc.js"
import type { ViewPorts } from "../../shared/presentation/ports.js"

/** Adapter: the view's ports, backed by OpenCode's client and the plugin's RPC. */
export function contextPorts(context: Plugin.Context): ViewPorts {
  const rpc = context.client.rpc(Definition)
  // The plugin runs in the project's location, which is where the session is.
  const options = (sessionID: string | undefined) => {
    const directory =
      sessionID === undefined ? context.location?.directory : context.data.session.get(sessionID)?.location.directory
    return directory === undefined ? undefined : { location: { directory } }
  }
  return {
    summary: (sessionID) => rpc.summary({ sessionID }, options(sessionID)),
    status: (sessionID) => rpc.status({}, options(sessionID)),
    rate: (sessionID, traceId, rating) => rpc.rate({ sessionID, traceId, rating }, options(sessionID)),
    onChanged: (listener) => rpc.events.on("changed", (event) => listener(event.data.sessionID)),
    onReconnect: (listener) => context.data.on("server.connected", listener),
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

/** The command that opens a web address in the user's browser, on this system. */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform) {
  if (platform === "darwin") return ["open", url]
  if (platform === "win32") return ["cmd", "/c", "start", "", url]
  return ["xdg-open", url]
}

/**
 * Opens a Langfuse link in the default browser. Only web addresses are opened, and the address is passed as an
 * argument, never through a shell. Returns whether the browser opener ran.
 */
export async function openUrl(url: string) {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) return false
  try {
    const child = Bun.spawn(openCommand(url), { stdin: "ignore", stdout: "ignore", stderr: "ignore" })
    return (await child.exited) === 0
  } catch {
    return false
  }
}
