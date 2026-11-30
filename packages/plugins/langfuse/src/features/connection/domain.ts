import type { LangfuseError } from "../../shared/langfuse-api.js"
import type { ConnectionStatus } from "../../shared/status.js"

/** Only a missing answer or a server error is worth retrying; refused keys and a wrong address stay wrong until the user changes them. */
export function shouldRetry(status: ConnectionStatus) {
  return status.state === "unreachable"
}

export function statusFromError(error: LangfuseError): ConnectionStatus {
  if (error.kind === "unreachable") return { state: "unreachable", message: error.message }
  if (error.kind === "unauthorized") return { state: "unauthorized", message: error.message }
  if (error.kind === "rejected" && (error.status ?? 0) >= 500) return { state: "unreachable", message: error.message }
  return { state: "unexpected", message: error.message }
}

export function describe(status: ConnectionStatus) {
  if (status.state === "disabled") return `Langfuse is off: ${status.reason}`
  if (status.state === "connecting") return "Connecting to Langfuse"
  if (status.state === "connected")
    return `Connected to Langfuse ${status.version}, project "${status.projectName}" (${status.projectId})`
  if (status.state === "unauthorized") return `${status.message}. Check LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY.`
  if (status.state === "unexpected") return `${status.message}. Check the host and endpoints in the plugin options.`
  return `${status.message}. Traces are kept and sent once it answers.`
}
