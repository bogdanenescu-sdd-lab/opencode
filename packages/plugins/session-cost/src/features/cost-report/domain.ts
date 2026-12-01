/**
 * Token counts as OpenCode stores them for every provider: `input` is the prompt not read from the cache, and
 * `reasoning` is kept apart from the visible `output`.
 */
export interface Tokens {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cache: { readonly read: number; readonly write: number }
}

export interface ModelRef {
  readonly providerID: string
  readonly id: string
}

/** One model request of a session or of one of its subagents: an assistant step or a compaction. */
export interface UsageRecord {
  readonly kind: "assistant" | "compaction"
  readonly subagent: boolean
  readonly model?: ModelRef
  readonly tokens?: Tokens
  readonly cost?: number
  readonly created: number
  /** When the response ended, if it has. */
  readonly finished?: number
}

export interface ModelUsage {
  /** `provider/model`, or undefined for a compaction that did not record its model. */
  readonly model?: ModelRef
  readonly requests: number
  readonly tokens: Tokens
  readonly cost: number
}

export interface CostReport {
  /** Busiest first. */
  readonly models: readonly ModelUsage[]
  readonly total: ModelUsage
  /** Time spent waiting for model responses, summed over requests. */
  readonly apiMs: number
  /** From the session's first message to its latest activity. */
  readonly wallMs: number
  /** Share of prompt tokens read from the cache; undefined before any prompt. */
  readonly cacheHitRate?: number
  /** Prompt size of the session's latest request, which is roughly what the next one starts from. */
  readonly lastPrompt?: { readonly tokens: number; readonly model: ModelRef }
  readonly subagentSessions: number
}

const zero: Tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

export function buildReport(input: {
  readonly records: readonly UsageRecord[]
  readonly startedAt: number
  readonly subagentSessions: number
}): CostReport {
  const byModel = new Map<string, ModelUsage>()
  for (const record of input.records) {
    const key = record.model === undefined ? "" : `${record.model.providerID}/${record.model.id}`
    byModel.set(key, add(byModel.get(key) ?? { model: record.model, requests: 0, tokens: zero, cost: 0 }, record))
  }
  const models = [...byModel.values()].toSorted((a, b) => totalTokens(b.tokens) - totalTokens(a.tokens))
  const total = input.records.reduce<ModelUsage>((sum, record) => add(sum, record), {
    requests: 0,
    tokens: zero,
    cost: 0,
  })
  const prompt = promptTokens(total.tokens)
  const latest = input.records
    .filter((record) => !record.subagent && record.kind === "assistant" && record.tokens && record.model)
    .toSorted((a, b) => b.created - a.created)[0]
  const lastActivity = Math.max(input.startedAt, ...input.records.map((record) => record.finished ?? record.created))
  return {
    models,
    total,
    apiMs: input.records.reduce(
      (sum, record) => sum + (record.finished === undefined ? 0 : Math.max(0, record.finished - record.created)),
      0,
    ),
    wallMs: lastActivity - input.startedAt,
    ...(prompt === 0 ? {} : { cacheHitRate: total.tokens.cache.read / prompt }),
    ...(latest?.tokens && latest.model
      ? { lastPrompt: { tokens: promptTokens(latest.tokens), model: latest.model } }
      : {}),
    subagentSessions: input.subagentSessions,
  }
}

export function promptTokens(tokens: Tokens) {
  return tokens.input + tokens.cache.read + tokens.cache.write
}

function totalTokens(tokens: Tokens) {
  return promptTokens(tokens) + tokens.output + tokens.reasoning
}

function add(usage: ModelUsage, record: UsageRecord): ModelUsage {
  const tokens = record.tokens ?? zero
  return {
    ...usage,
    requests: usage.requests + 1,
    cost: usage.cost + (record.cost ?? 0),
    tokens: {
      input: usage.tokens.input + tokens.input,
      output: usage.tokens.output + tokens.output,
      reasoning: usage.tokens.reasoning + tokens.reasoning,
      cache: {
        read: usage.tokens.cache.read + tokens.cache.read,
        write: usage.tokens.cache.write + tokens.cache.write,
      },
    },
  }
}
