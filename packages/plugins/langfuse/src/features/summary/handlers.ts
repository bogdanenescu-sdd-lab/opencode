import { Effect } from "effect"
import type { Status, Summary } from "../../rpc.js"
import type { ConnectionStatus } from "../../shared/status.js"
import type { Settings } from "../../shared/settings.js"
import type { Turn } from "../../shared/turns.js"
import type { SummaryData } from "./domain.js"

/** Where a screen can open a trace or a session in the Langfuse UI. Known once the project is. */
export interface Links {
  readonly trace: (traceId: string) => string
  readonly session: (sessionID: string) => string
}

export interface HandlerPorts {
  readonly summary: (sessionID: string, active: Turn | undefined, now: number) => SummaryData | undefined
  readonly active: (sessionID: string) => Turn | undefined
  /** What Langfuse holds for a session the plugin has not seen run. Nothing when it is not asked or cannot say. */
  readonly history: (sessionID: string) => Effect.Effect<SummaryData | undefined>
  readonly connection: () => ConnectionStatus
  /** Absent while the plugin is off. */
  readonly settings: Pick<Settings, "host" | "environment" | "captureContent"> | undefined
  readonly delivery: () => Status["delivery"] | undefined
  /** Absent until the connection to Langfuse has said which project the keys belong to. */
  readonly links: () => Links | undefined
  readonly now: () => number
}

/** Adapter: answers the plugin's RPC from the figures it keeps. */
export function summaryHandlers(ports: HandlerPorts) {
  return {
    summary: (input: { readonly sessionID: string }): Effect.Effect<Summary | null> =>
      Effect.gen(function* () {
        const live = ports.summary(input.sessionID, ports.active(input.sessionID), ports.now())
        const data = live ?? (yield* ports.history(input.sessionID))
        if (data === undefined) return null
        const links = ports.links()
        return {
          ...data,
          turns: data.turns.map((turn) => ({
            ...turn,
            ...(links === undefined ? {} : { url: links.trace(turn.traceId) }),
          })),
          ...(links === undefined ? {} : { url: links.session(input.sessionID) }),
        }
      }),
    status: (): Effect.Effect<Status> => Effect.sync(() => status(ports)),
  }
}

function status(ports: HandlerPorts): Status {
  const connection = ports.connection()
  const delivery = ports.delivery()
  return {
    state: connection.state,
    ...("message" in connection ? { message: connection.message } : {}),
    ...(connection.state === "disabled" ? { message: connection.reason } : {}),
    ...(connection.state === "connected"
      ? { version: connection.version, projectId: connection.projectId, projectName: connection.projectName }
      : {}),
    host: ports.settings?.host ?? "",
    environment: ports.settings?.environment ?? "",
    captureContent: ports.settings?.captureContent ?? false,
    delivery: {
      queuedSpans: delivery?.queuedSpans ?? 0,
      sentSpans: delivery?.sentSpans ?? 0,
      droppedSpans: delivery?.droppedSpans ?? 0,
      failedSpans: delivery?.failedSpans ?? 0,
      retries: delivery?.retries ?? 0,
      ...(delivery?.lastError === undefined ? {} : { lastError: delivery.lastError }),
      ...(delivery?.lastSuccessAt === undefined ? {} : { lastSuccessAt: delivery.lastSuccessAt }),
    },
  }
}
