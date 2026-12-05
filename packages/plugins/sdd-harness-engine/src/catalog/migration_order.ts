// Gate `migrations`: database migrations are named by the convention, versions are unique, new ones are newer than every
// existing one, and migrations that already existed at the checkpoint are never modified (applied history is
// immutable). Ported from gen-harness catalog/migration_order.py.
//
// catalog.migrations: {dir: db/migration, pattern: '^V(\d+)__[a-z0-9_]+\.sql$'}

import { existsSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { pyMatch, pyRegex } from "../pyregex.js"
import { settings } from "./common.js"

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "migrations")
  const dir = cfg.dir ? String(cfg.dir) : ""
  const source = String(cfg.pattern ?? "^V(\\d+)__[a-z0-9_]+\\.sql$")
  const pattern = pyRegex(source)
  if (!dir) return new GateResult("migrations", false, "catalog.migrations.dir is not configured")
  const folder = path.join(context.root, dir)
  const names = existsSync(folder) && statSync(folder).isDirectory() ? readdirSync(folder).sort() : []
  const problems: string[] = []
  const versions = new Map<number, string>()
  for (const name of names) {
    const match = pyMatch(pattern, name)
    if (!match) {
      problems.push(`${dir}/${name}: does not match ${source}`)
      continue
    }
    const version = Number.parseInt(match[1] ?? "", 10)
    const other = versions.get(version)
    if (other !== undefined) problems.push(`${dir}/${name}: version ${version} also used by ${other}`)
    versions.set(version, name)
  }
  const mine = new Set(context.changed.filter((file) => file.startsWith(`${dir}/`)).map((file) => path.basename(file)))
  if (context.checkpoint && mine.size > 0) {
    const diff = Bun.spawnSync(["git", "diff", "--name-status", context.checkpoint, "--", dir], { cwd: context.root }).stdout.toString()
    for (const entry of diff.split("\n").filter(Boolean)) {
      const tab = entry.indexOf("\t")
      const status = tab === -1 ? entry : entry.slice(0, tab)
      if (/^[MDR]/.test(status)) problems.push(`${tab === -1 ? "" : entry.slice(tab + 1)}: an existing migration was changed or removed (add a new migration instead)`)
    }
    const old = [...versions].filter(([, name]) => !mine.has(name)).map(([version]) => version)
    const fresh = [...versions].filter(([, name]) => mine.has(name)).map(([version]) => version)
    if (old.length > 0 && fresh.length > 0 && Math.min(...fresh) <= Math.max(...old))
      problems.push(`new migration version ${Math.min(...fresh)} is not newer than existing version ${Math.max(...old)}`)
  }
  return new GateResult("migrations", problems.length === 0, problems.length > 0 ? "migration problems" : "migrations ok", problems.join("\n"))
}

export const GATES = { migrations: gate }
