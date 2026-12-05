// Gate `slices` (Python): a feature package never imports another feature package, and shared code never imports a
// feature. Ported from gen-harness catalog/slice_imports.py. Every way of naming a module counts (`import a.b`,
// `from a import b`, relative imports, attribute paths on an imported package, `importlib.import_module` and
// `__import__` with a literal name, the same inside a literal `exec` or `eval`); a dynamic import with a computed name
// is refused. Python's own parser reads the files (python_imports.py): this gate judges Python projects, which have
// python3, and only that parser knows every form and refuses what does not parse.
//
// catalog.slice_imports: {root: src/app, package: app, shared: [shared]}

import { existsSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { isFile, settings, strings } from "./common.js"

const HELPER = path.join(import.meta.dir, "python_imports.py")

type Parsed = { imports: [number, string[] | null][] } | { syntax_error: number | null }

/** The sub-folder of the slices' root a module path points into, or undefined. */
function sliceOf(target: string[], prefixes: string[][]) {
  for (const prefix of prefixes)
    if (target.length > prefix.length && prefix.every((part, index) => target[index] === part)) return target[prefix.length]
  return undefined
}

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "slice_imports")
  const root = String(cfg.root || "").replace(/^\/+|\/+$/g, "")
  if (!root) return new GateResult("slices", false, "catalog.slice_imports.root is not configured")
  const pack = "package" in cfg ? String(cfg.package ?? "None") : path.basename(root)
  const prefix = pack.split(".").filter(Boolean)
  const rootParts = root.split("/")
  const prefixes = [prefix, ...(rootParts.join("/") !== prefix.join("/") || rootParts.length !== prefix.length ? [rootParts] : [])]
  const shared = new Set("shared" in cfg ? strings(cfg.shared) : ["shared"])
  const folder = path.join(context.root, root)
  const slices = new Set(
    existsSync(folder) && statSync(folder).isDirectory()
      ? readdirSync(folder).filter((name) => statSync(path.join(folder, name)).isDirectory() && !name.startsWith(".") && !name.startsWith("_"))
      : [],
  )
  const files = context.changed
    .filter((rel) => rel.endsWith(".py") && rel.startsWith(`${root}/`) && isFile(path.join(context.root, rel)))
    .map((rel) => {
      const inner = rel.slice(root.length + 1).split("/")
      const last = inner.at(-1) ?? ""
      const module = [...prefix, ...inner.slice(0, -1), ...(last === "__init__.py" ? [] : [last.slice(0, -3)])]
      // A file directly in the root belongs to no slice.
      return { rel, own: inner.length > 1 ? (inner[0] ?? "") : "", module }
    })
  if (files.length === 0) return new GateResult("slices", true, "slice boundaries hold", "")
  const parsed = parse(context.root, files)
  if (typeof parsed === "string") return new GateResult("slices", false, "the Python sources could not be read", parsed)
  const problems: string[] = []
  files.forEach((file, index) => {
    const result = parsed[index]
    if (!result) return
    if ("syntax_error" in result) {
      problems.push(`${file.rel}:${result.syntax_error ?? "None"}: does not parse`)
      return
    }
    for (const [line, target] of result.imports) {
      if (target === null) {
        problems.push(`${file.rel}:${line}: a dynamic import with a computed name cannot be checked; import the module by name`)
        continue
      }
      const other = sliceOf(target, prefixes)
      if (other === undefined || !slices.has(other) || other === file.own) continue
      if (shared.has(file.own)) problems.push(`${file.rel}:${line}: shared code imports the slice '${other}'`)
      else if (!shared.has(other))
        problems.push(
          `${file.rel}:${line}: slice '${file.own || "(root)"}' imports slice '${other}' (move what both need into ${[...shared].sort().join(" or ") || "a shared package"})`,
        )
    }
  })
  const unique = [...new Set(problems)]
  return new GateResult("slices", unique.length === 0, unique.length === 0 ? "slice boundaries hold" : "slice boundaries broken", unique.slice(0, 40).join("\n"))
}

/** The imports of each file, from python3 running the helper; a message when python3 cannot be run. */
function parse(root: string, files: { rel: string; module: string[] }[]): Parsed[] | string {
  const input = JSON.stringify({ files: files.map((file) => ({ path: path.join(root, file.rel), module: file.module })) })
  const result = Bun.spawnSync(["python3", HELPER], { stdin: Buffer.from(input), cwd: root })
  if (result.exitCode !== 0) return `python3 ${path.basename(HELPER)} failed (exit ${result.exitCode}): ${result.stderr.toString().trim().split("\n").at(-1) ?? ""}`
  return JSON.parse(result.stdout.toString()) as Parsed[]
}

export const GATES = { slices: gate }
