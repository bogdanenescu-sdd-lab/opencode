// The Langfuse RPC's answers (src/rpc.ts), as plain types for the panel's JSDoc. The desktop app reads only this
// folder's JavaScript, so this file exists for type checking alone; test/gui-types.test.ts checks that it matches the
// contract in both directions.

declare global {
  interface LangfuseTokens {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cacheRead: number
    readonly cacheWrite: number
  }

  interface LangfuseTurnRow {
    readonly traceId: string
    readonly startedAt: number
    readonly endedAt?: number
    readonly outcome: "running" | "succeeded" | "failed" | "interrupted"
    readonly durationMs: number
    readonly agent?: string
    readonly models: ReadonlyArray<string>
    readonly steps: number
    readonly toolCalls: number
    readonly errors: number
    readonly cost: number
    readonly tokens: LangfuseTokens
    readonly subagent: boolean
    readonly rating?: "good" | "bad"
    readonly url?: string
  }

  interface LangfuseTotals {
    readonly turns: number
    readonly steps: number
    readonly toolCalls: number
    readonly compactions: number
    readonly failedTurns: number
    readonly interruptedTurns: number
    readonly stepErrors: number
    readonly toolErrors: number
    readonly cost: number
    readonly tokens: LangfuseTokens
    readonly durationMs: number
  }

  interface LangfuseSummary {
    readonly sessionID: string
    readonly running: boolean
    readonly totals: LangfuseTotals
    readonly averageFirstTokenMs?: number
    readonly averageStepMs?: number
    readonly turns: ReadonlyArray<LangfuseTurnRow>
    readonly url?: string
    readonly source?: "live" | "history"
    readonly since: number
  }

  interface LangfuseStatus {
    readonly state: "disabled" | "connecting" | "connected" | "unreachable" | "unauthorized" | "unexpected"
    readonly message?: string
    readonly version?: string
    readonly projectId?: string
    readonly projectName?: string
    readonly host: string
    readonly environment: string
    readonly captureContent: boolean
    readonly delivery: {
      readonly queuedSpans: number
      readonly sentSpans: number
      readonly droppedSpans: number
      readonly failedSpans: number
      readonly retries: number
      readonly lastError?: string
      readonly lastSuccessAt?: number
    }
  }
}

export {}
