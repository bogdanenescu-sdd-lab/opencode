import path from "path"
import { Effect } from "effect"
import { genesis, hashLine, retentionFileName } from "../record/chain.js"
import { chainFiles } from "../record/store.js"

export interface Report {
  readonly files: number
  readonly entries: number
  /** Each break in the record, naming the file and line. Empty when the record is intact. */
  readonly problems: readonly string[]
}

/**
 * Checks the whole record in a folder: every line of every file against its hash, each file's link to the file before
 * it, and that a file no longer there was removed on schedule. It finds lines that were changed, removed, added or
 * reordered by editing the files. It cannot catch someone who rewrites every hash after a change; keep a copy outside
 * the machine for that.
 */
export function verifyRecord(directory: string) {
  return Effect.tryPromise({
    try: () => verify(directory),
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  })
}

async function verify(directory: string): Promise<Report> {
  const problems: string[] = []
  const names = await chainFiles(directory)
  const hashes = new Map<string, Set<string>>()
  // A file already reported broken is not also blamed for the next file's link into it.
  const broken = new Set<string>()
  const links: { file: string; previousFile: string; previousHash: string }[] = []
  let entries = 0
  for (const name of names) {
    const result = await checkFile(path.join(directory, name), name)
    problems.push(...result.problems)
    if (result.problems.length > 0) broken.add(name)
    hashes.set(name, result.hashes)
    entries += Math.max(0, result.lines.length - 1)
    const start = result.lines[0]
    if (start?.event !== "chain.start") {
      problems.push(`${name}: does not start with chain.start, so its beginning was removed`)
      continue
    }
    if (typeof start.previousFile === "string" && typeof start.previousHash === "string")
      links.push({ file: name, previousFile: start.previousFile, previousHash: start.previousHash })
  }
  const removed = await checkRetention(directory, problems)
  for (const link of links) {
    if (broken.has(link.previousFile)) continue
    const previous = hashes.get(link.previousFile)
    if (previous?.has(link.previousHash)) continue
    if (previous) {
      problems.push(`${link.file}: follows ${link.previousFile}, which no longer holds the line it followed`)
      continue
    }
    if (!removed.has(link.previousFile))
      problems.push(`${link.file}: follows ${link.previousFile}, which is missing and was not removed on schedule`)
  }
  return { files: names.length, entries, problems }
}

/** The names of files removed on schedule, from `retention.jsonl`, whose own chain is checked too. */
async function checkRetention(directory: string, problems: string[]) {
  const file = path.join(directory, retentionFileName)
  if (!(await Bun.file(file).exists())) return new Set<string>()
  const result = await checkFile(file, retentionFileName)
  problems.push(...result.problems)
  return new Set(result.lines.flatMap((line) => (typeof line.file === "string" ? [line.file] : [])))
}

async function checkFile(file: string, name: string) {
  const problems: string[] = []
  const hashes = new Set<string>()
  const lines: Record<string, unknown>[] = []
  let previous = genesis
  const text = (await Bun.file(file).text()).trimEnd()
  for (const [index, raw] of (text ? text.split("\n") : []).entries()) {
    const where = `${name} line ${index + 1}`
    const parsed = parse(raw)
    if (!parsed) {
      problems.push(`${where}: is not a record line`)
      break
    }
    const { hash, ...line } = parsed
    if (typeof hash !== "string" || hash !== hashLine(previous, line)) {
      problems.push(`${where}: does not match its hash, so it or a line before it was changed`)
      break
    }
    hashes.add(hash)
    lines.push(line)
    previous = hash
  }
  return { problems, hashes, lines }
}

function parse(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw)
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}
