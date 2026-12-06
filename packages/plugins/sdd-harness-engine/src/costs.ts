// Token and cost accounting. Every attempt's use is added to the task's record and written to the ledger; budgets
// (`budget.*`) are checked against these sums; `sdd-harness status --cost` reports them by task, kind and ladder step.
// Ported from gen-harness costs.py.

export const FIELDS = ["input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_usd"] as const

type Field = (typeof FIELDS)[number]
export type Usage = Partial<Record<Field | "attempts", number>>

export function add(total: Usage | undefined, usage: Usage): Usage {
  const sums = Object.fromEntries(FIELDS.map((field) => [field, (total?.[field] ?? 0) + (usage[field] ?? 0)]))
  return { ...sums, cost_usd: round(sums.cost_usd ?? 0), attempts: (total?.attempts ?? 0) + 1 }
}

/** Billable work: input, output and cache writes (cache reads are the cheap part and are listed apart). */
export function tokens(usage: Usage | undefined) {
  return Math.trunc((usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0) + (usage?.cache_write_tokens ?? 0))
}

export function over(limitUsd: number, limitTokens: number, usage: Usage | undefined) {
  const cost = usage?.cost_usd ?? 0
  if (limitUsd && cost >= limitUsd) return `$${fixed(cost, 2)} spent, the limit is $${fixed(limitUsd, 2)}`
  if (limitTokens && tokens(usage) >= Math.trunc(limitTokens))
    return `${tokens(usage)} tokens used, the limit is ${Math.trunc(limitTokens)}`
  return ""
}

export function taskOver(budget: Record<string, number>, usage: Usage | undefined) {
  return over(budget.task_usd ?? 0, budget.task_tokens ?? 0, usage)
}

export function runOver(budget: Record<string, number>, usage: Usage | undefined) {
  return over(budget.run_usd ?? 0, budget.run_tokens ?? 0, usage)
}

interface Entry {
  readonly event?: string
  readonly task?: string | null
  readonly mode?: string
  readonly usage?: Usage
}

/** The ledger's `attempt` entries that carry token use: what every cost figure is summed from. */
function attemptsOf(entries: Iterable<Entry>) {
  return [...entries].filter((entry) => entry.event === "attempt" && entry.usage)
}

/** Everything spent so far, the `total` row of `report`; undefined before the first attempt. */
export function total(entries: Iterable<Entry>) {
  return attemptsOf(entries).reduce<Usage | undefined>((sum, entry) => add(sum, entry.usage ?? {}), undefined)
}

/** Totals from the ledger's `attempt` entries: per task, per kind and per ladder step (mode). */
export function report(entries: Iterable<Entry>, kinds: Record<string, string>) {
  const attempts = attemptsOf(entries)
  if (attempts.length === 0) return "no token use recorded yet"
  const task = (entry: Entry) => entry.task || "?"
  const group = (key: (entry: Entry) => string) =>
    attempts.reduce<Record<string, Usage>>(
      (table, entry) => ({ ...table, [key(entry)]: add(table[key(entry)], entry.usage ?? {}) }),
      {},
    )
  return [
    rows("by task", group(task)),
    rows("by kind", group((entry) => kinds[task(entry)] ?? "(not in backlog)")),
    rows("by ladder step", group((entry) => entry.mode ?? "?")),
    rows("total", { all: total(attempts) ?? {} }),
  ].join("\n\n")
}

// gen-harness's report layout: a 22-wide name, then attempts 9, input 11, output 10, cache wr 10, cache rd 11, cost 10.
const WIDTHS = [9, 11, 10, 10, 11, 10]

function rows(title: string, table: Record<string, Usage>) {
  const order = Object.keys(table).sort((left, right) => {
    const a = table[left] ?? {}
    const b = table[right] ?? {}
    return (b.cost_usd ?? 0) - (a.cost_usd ?? 0) || tokens(b) - tokens(a) || compare(left, right)
  })
  const line = (key: string) => {
    const usage = table[key] ?? {}
    const count = (field: Field) => String(Math.trunc(usage[field] ?? 0))
    return row(key, [
      String(usage.attempts ?? 0),
      count("input_tokens"),
      count("output_tokens"),
      count("cache_write_tokens"),
      count("cache_read_tokens"),
      fixed(usage.cost_usd ?? 0, 2),
    ])
  }
  return [row(title, ["attempts", "input", "output", "cache wr", "cache rd", "cost $"]), ...order.map(line)].join("\n")
}

function row(name: string, cells: string[]) {
  return name.padEnd(22) + cells.map((cell, index) => cell.padStart(WIDTHS[index] ?? 10)).join("")
}

/**
 * A number with `digits` decimals the way Python formats it: an exact tie (0.125 at two decimals) goes to the even
 * digit, where JavaScript's toFixed rounds it up. Every other value rounds the same way in both.
 */
export function fixed(value: number, digits: number) {
  const scaled = value * 10 ** digits
  const floor = Math.floor(scaled)
  if (scaled - floor !== 0.5) return value.toFixed(digits)
  return ((floor % 2 === 0 ? floor : floor + 1) / 10 ** digits).toFixed(digits)
}

function compare(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0
}

function round(value: number) {
  return Math.round(value * 1e6) / 1e6
}

/** An attempt's use as the ledger records it. */
export function of(result: Partial<Record<Field, number>>): Usage {
  return Object.fromEntries(FIELDS.map((field) => [field, result[field] || 0]))
}
