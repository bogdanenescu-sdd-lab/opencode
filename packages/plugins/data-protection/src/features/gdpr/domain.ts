/** A session as the rights requests see it. */
export interface SessionEntry<Id extends string = string> {
  readonly id: Id
  /** The session that started this one, for a subagent session. */
  readonly parentID?: Id
  readonly title: string
}

/** Everything OpenCode stores of one session: its details and its messages. */
export interface Transcript {
  readonly info: unknown
  readonly messages: readonly unknown[]
}

/** Which sessions a request covers. */
export type Scope =
  | { readonly kind: "session"; readonly id: string }
  | { readonly kind: "all" }
  | { readonly kind: "mentioning"; readonly term: string }

/** The session and every subagent session below it, the session first. */
export function withDescendants<Id extends string>(sessions: readonly SessionEntry<Id>[], id: Id) {
  const found: Id[] = [id]
  for (let index = 0; index < found.length; index++)
    found.push(...sessions.filter((session) => session.parentID === found[index]).map((session) => session.id))
  return found
}

/**
 * The selected sessions without those whose parent, or a session further up, is also selected: removing a session
 * removes the subagent sessions below it.
 */
export function outermost<Id extends string>(sessions: readonly SessionEntry<Id>[], selected: readonly Id[]) {
  const chosen = new Set(selected)
  const parents = new Map(sessions.map((session) => [session.id, session.parentID]))
  const hasSelectedAncestor = (id: Id) => {
    const seen = new Set<Id>()
    for (let parent = parents.get(id); parent !== undefined && !seen.has(parent); parent = parents.get(parent)) {
      if (chosen.has(parent)) return true
      seen.add(parent)
    }
    return false
  }
  return selected.filter((id) => !hasSelectedAncestor(id))
}

/**
 * Whether the term appears in any text of the session, ignoring case: the title, what was typed, the answers, tool
 * calls and their output. Only text is searched, not field names, so the term must be part of what was said.
 */
export function mentions(transcript: Transcript, term: string) {
  const needle = term.trim().toLowerCase()
  if (needle === "") return false
  const search = (value: unknown): boolean => {
    if (typeof value === "string") return value.toLowerCase().includes(needle)
    if (Array.isArray(value)) return value.some(search)
    if (typeof value === "object" && value !== null) return Object.values(value).some(search)
    return false
  }
  return search(transcript.info) || search(transcript.messages)
}

/**
 * The file a person receives, in a structured, machine-readable form (GDPR Articles 15 and 20). The term a search
 * used is included, so whoever answers the request can say what was searched for.
 */
export function exportBundle(scope: Scope, transcripts: readonly Transcript[], now: Date) {
  return {
    format: "opencode-personal-data-export",
    version: 1,
    exported: now.toISOString(),
    scope: scope.kind,
    ...(scope.kind === "mentioning" ? { matching: scope.term } : {}),
    note: "Every stored session in scope, with its messages. A message still being written when the export ran is not included.",
    sessions: transcripts,
  }
}

/** `opencode-personal-data-2026-12-02T12-00-00Z.json`: sortable, and valid on every file system. */
export function exportFileName(now: Date) {
  return `opencode-personal-data-${now.toISOString().slice(0, 19).replaceAll(":", "-")}Z.json`
}
