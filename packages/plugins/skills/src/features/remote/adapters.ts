import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import type { Fetched } from "./use-case.js"

/** A GET with an optional `If-None-Match`, which fails on anything but 200 and 304. */
export function httpFetch(options: { readonly timeoutMs: number }) {
  return (url: string, etag?: string) =>
    Effect.tryPromise(async (): Promise<Fetched> => {
      const response = await fetch(url, {
        headers: etag === undefined ? {} : { "if-none-match": etag },
        redirect: "error",
        signal: AbortSignal.timeout(options.timeoutMs),
      })
      if (response.status !== 200 && response.status !== 304) throw new Error(`${url} answered HTTP ${response.status}`)
      const header = response.headers.get("etag")
      return {
        status: response.status,
        ...(header === null ? {} : { etag: header }),
        body: response.status === 304 ? new Uint8Array() : new Uint8Array(await response.arrayBuffer()),
      }
    })
}

/**
 * Writes a skill's files to `<cache>/<source hash>/<name>`: into a new folder first, which then takes the old one's
 * place, so a reader never sees half of an update.
 */
export function diskStore(cache: string) {
  return (source: string, name: string, files: ReadonlyMap<string, Uint8Array>) =>
    Effect.tryPromise(async () => {
      const root = path.join(cache, new Bun.CryptoHasher("sha256").update(source).digest("hex").slice(0, 16))
      const target = path.join(root, name)
      const token = crypto.randomUUID()
      const staging = `${target}.new-${token}`
      const old = `${target}.old-${token}`
      try {
        for (const [file, bytes] of files) {
          const destination = path.join(staging, file)
          // The index was checked already; this keeps a bad path from ever writing outside the folder.
          if (!destination.startsWith(`${staging}${path.sep}`)) throw new Error(`unsafe path ${file}`)
          await mkdir(path.dirname(destination), { recursive: true })
          await writeFile(destination, bytes)
        }
        await rename(target, old).catch(() => undefined)
        await rename(staging, target)
        await rm(old, { recursive: true, force: true })
        return target
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
    })
}
