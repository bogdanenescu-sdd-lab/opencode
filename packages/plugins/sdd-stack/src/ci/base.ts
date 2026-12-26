// Shared CI plumbing: the result, the token lookup, the push, and an HTTP getter tests replace. Ported from
// gen-harness ci/base.py.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import type { Clock } from "../clock.js"

export interface CiResult {
  readonly ok: boolean
  readonly summary: string
  readonly detail: string
}

export function result(ok: boolean, summary: string, detail = ""): CiResult {
  return { ok, summary, detail }
}

/**
 * The token comes from the environment or from `.env` in the repository root (gitignored). It is read on demand and
 * never put into the process environment, so it cannot reach the model run or the gate commands.
 */
export function readToken(root: string, name: string) {
  if (process.env[name]) return process.env[name]
  const file = path.join(root, ".env")
  if (!existsSync(file)) return undefined
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const at = line.trim().indexOf("=")
    if (at < 0) continue
    const key = line.trim().slice(0, at)
    const value = line.trim().slice(at + 1)
    if (key === name && value) return value.trim().replace(/^['"]+|['"]+$/g, "")
  }
  return undefined
}

/** A failure to reach the CI service, or an answer it could not read; the pipeline counts as not green. */
export class NetworkError extends Error {}

export abstract class CiBackend {
  readonly tokenVar: string = "CI_TOKEN"

  constructor(
    readonly root: string,
    readonly cfg: Record<string, unknown>,
    readonly clock: Clock,
  ) {}

  /** Pushes the branch; an error text, or undefined. */
  async push() {
    const done = Bun.spawnSync(["git", "push", String(this.cfg.remote || "origin"), `HEAD:refs/heads/${this.cfg.branch}`], {
      cwd: this.root,
      timeout: 600_000,
    })
    if (done.exitCode === 0) return undefined
    return Array.from((done.stderr.toString() || done.stdout.toString()).trim()).slice(-1500).join("")
  }

  abstract wait(sha: string): Promise<CiResult>

  /** One GET of the service's API: parsed JSON, or the text with `raw`. Tests replace it. */
  get: (url: string, raw?: boolean) => Promise<unknown> = (url, raw = false) => this.request(url, raw)

  protected token() {
    const name = String(this.cfg.token_var || this.tokenVar)
    const token = readToken(this.root, name)
    if (!token) throw new NetworkError(`${name} is not set (environment or .env)`)
    return token
  }

  protected abstract headers(): Record<string, string>

  private async request(url: string, raw: boolean) {
    const response = await fetch(url, { headers: this.headers(), signal: AbortSignal.timeout(60_000) }).catch((error: unknown) => {
      throw new NetworkError(error instanceof Error ? error.message : String(error))
    })
    if (!response.ok) throw new NetworkError(`HTTP Error ${response.status}: ${response.statusText}`)
    const body = await response.text()
    if (raw) return body
    return parse(body)
  }

  protected setting(key: string, fallback: number) {
    return Number(this.cfg[key] ?? fallback)
  }
}

function parse(body: string): unknown {
  // An answer that is not JSON is a network problem for the caller, as in gen-harness.
  try {
    return JSON.parse(body)
  } catch (error) {
    throw new NetworkError(error instanceof Error ? error.message : String(error))
  }
}
