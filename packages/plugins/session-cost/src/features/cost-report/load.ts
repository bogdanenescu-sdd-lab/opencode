import type { OpenCodeClient, SessionMessageInfo } from "@opencode/client"
import type { UsageRecord } from "./domain.js"

const pageSize = 200

/**
 * Reads a session's whole history from the server, page by page, rather than what the terminal UI holds in memory,
 * which may be only the latest part of a long session. Subagent sessions, and theirs, are read too.
 */
export async function loadUsage(client: OpenCodeClient, sessionID: string) {
  const subagents = await descendants(client, sessionID)
  const sessions = [{ id: sessionID, subagent: false }, ...subagents.map((id) => ({ id, subagent: true }))]
  const histories = await Promise.all(
    sessions.map(async (session) => ({ ...session, messages: await messages(client, session.id) })),
  )
  const main = histories[0]?.messages ?? []
  return {
    records: histories.flatMap((history) => history.messages.flatMap((message) => toRecord(message, history.subagent))),
    startedAt: main[0]?.time.created ?? Date.now(),
    subagentSessions: subagents.length,
  }
}

function toRecord(message: SessionMessageInfo, subagent: boolean): UsageRecord[] {
  if (message.type === "assistant")
    return [
      {
        kind: "assistant",
        subagent,
        model: message.model,
        ...(message.tokens === undefined ? {} : { tokens: message.tokens }),
        ...(message.cost === undefined ? {} : { cost: message.cost }),
        created: message.time.created,
        ...finished(message.time.streamed ?? message.time.completed),
      },
    ]
  // A running compaction has not used anything yet; a failed one may have.
  if (message.type === "compaction" && message.status !== "running")
    return [
      {
        kind: "compaction",
        subagent,
        ...("model" in message && message.model !== undefined ? { model: message.model } : {}),
        ...(message.tokens === undefined ? {} : { tokens: message.tokens }),
        ...(message.cost === undefined ? {} : { cost: message.cost }),
        created: message.time.created,
      },
    ]
  return []
}

function finished(at: number | undefined) {
  return at === undefined ? {} : { finished: at }
}

async function messages(client: OpenCodeClient, sessionID: string) {
  const all: SessionMessageInfo[] = []
  for (let cursor: string | undefined; ; ) {
    const page = await client.message.list(
      cursor === undefined ? { sessionID, limit: pageSize, order: "asc" } : { sessionID, limit: pageSize, cursor },
    )
    all.push(...page.data)
    if (page.data.length < pageSize || !page.cursor.next) return all
    cursor = page.cursor.next
  }
}

async function descendants(client: OpenCodeClient, sessionID: string): Promise<string[]> {
  const children: string[] = []
  for (let cursor: string | undefined; ; ) {
    const page = await client.session.list({ parentID: sessionID, limit: pageSize, ...(cursor ? { cursor } : {}) })
    children.push(...page.data.map((session) => session.id))
    if (page.data.length < pageSize || !page.cursor.next) break
    cursor = page.cursor.next
  }
  const nested = await Promise.all(children.map((child) => descendants(client, child)))
  return [...children, ...nested.flat()]
}
