import { appendFile, chmod, mkdir, readdir, rm, stat } from "fs/promises"
import path from "path"
import { Effect } from "effect"
import { chainFileDay, chainFileName, expired, genesis, retentionFileName, seal, type RecordLine } from "./chain.js"
import type { Entry } from "./domain.js"

/** Where this process's chain stands: the file it writes and the hash of its latest line. */
export interface ChainState {
  file?: string
  hash: string
}

/**
 * Appends an entry to this process's chain. A new day, or the first entry of a process, starts a file with a
 * `chain.start` line naming the newest other file and its latest hash, so removing a whole file shows too. Lines are
 * only ever added. The folder and files are readable by their owner only, since entries name users and sessions.
 */
export function appendEntry(directory: string, entry: Entry, at: number, run: string, state: ChainState) {
  return attempt(async () => {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const name = chainFileName(at, run)
    // The lines written, sealed, for a copy elsewhere.
    const written: RecordLine[] = []
    if (state.file !== name) {
      const previous = await newestChainFile(directory, name)
      const start = seal(
        {
          time: entry.time,
          event: "chain.start",
          ...(previous ? { previousFile: previous.name, previousHash: previous.hash } : {}),
        },
        genesis,
      )
      await write(path.join(directory, name), start)
      written.push(start)
      state.file = name
      state.hash = start.hash
    }
    const line = seal(entry, state.hash)
    await write(path.join(directory, name), line)
    written.push(line)
    state.hash = line.hash
    return written
  })
}

/**
 * Removes the day files past the retention period. Each removal is first written to `retention.jsonl` with the file's
 * latest hash, chained like the rest, so a check can tell a file removed on schedule from one removed by hand.
 */
export function pruneFiles(directory: string, now: number, retentionDays: number) {
  return attempt(async () => {
    const names = await chainFiles(directory)
    const old = names.filter((name) => expired(chainFileDay(name) ?? "", now, retentionDays))
    if (old.length === 0) return 0
    const log = path.join(directory, retentionFileName)
    const state = { hash: await lastHash(log) }
    for (const name of old) {
      const line = seal(
        {
          time: new Date(now).toISOString(),
          event: "file.removed",
          file: name,
          lastHash: await lastHash(path.join(directory, name)),
        },
        state.hash,
      )
      await write(log, line)
      state.hash = line.hash
      await rm(path.join(directory, name))
    }
    return old.length
  })
}

/** The chain files in a folder, by name. */
export async function chainFiles(directory: string) {
  const names = await readdir(directory).catch(() => [] as string[])
  return names.filter((name) => chainFileDay(name) !== undefined).toSorted()
}

/** The hash of a file's latest line, or the genesis hash for a missing or empty file. */
export async function lastHash(file: string) {
  const handle = Bun.file(file)
  if (!(await handle.exists())) return genesis
  const lines = (await handle.text()).trimEnd().split("\n")
  const last = lines[lines.length - 1]
  if (!last) return genesis
  // A damaged last line must not stop the record: the next file then links to the genesis hash, and a check shows
  // the damage.
  const hash = /"hash":"([0-9a-f]{64})"/.exec(last)?.[1]
  return hash ?? genesis
}

async function newestChainFile(directory: string, except: string) {
  const names = (await chainFiles(directory)).filter((name) => name !== except)
  const dated = await Promise.all(
    names.map(async (name) => ({ name, modified: (await stat(path.join(directory, name))).mtimeMs })),
  )
  // Files written within one clock tick share a modification time; their names, which start with the date, then decide.
  const newest = dated.toSorted((a, b) => b.modified - a.modified || b.name.localeCompare(a.name))[0]
  return newest ? { name: newest.name, hash: await lastHash(path.join(directory, newest.name)) } : undefined
}

async function write(file: string, line: Readonly<Record<string, unknown>>) {
  await appendFile(file, `${JSON.stringify(line)}\n`, { mode: 0o600 })
  // appendFile applies the mode only when it creates the file; a file created otherwise keeps its own.
  if (process.platform !== "win32") await chmod(file, 0o600)
}

function attempt<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))) })
}
