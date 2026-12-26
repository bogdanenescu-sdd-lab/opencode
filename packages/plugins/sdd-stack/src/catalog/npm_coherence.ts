// Gate `uistack`: the web UI is one coherent set of packages, read from the lock file (lockfileVersion 2 or 3):
// the `single` packages exist in one version, at the top level only; a package installed under an alias is judged by
// its real name; nothing `forbidden` is installed; package.json and the lock file agree. Runs only when the manifest or
// the lock changed (or `always: true`). Ported from gen-harness catalog/npm_coherence.py.
//
// catalog.npm: {manifest, lock, single: [react, react-dom], forbidden: ["vue", "@angular/*"], always: false}

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { fnmatch } from "../glob.js"
import { isMapping } from "../yaml.js"
import { isFile, readText, settings, strings } from "./common.js"

const TARBALL = /\/((?:@[^/@]+\/)?[^/@]+)\/-\/[^/]+\.tgz/

/** The package that is really installed: the archive's registry address says most, then the recorded name, then the key. */
function name(key: string, info: Record<string, unknown>) {
  const resolved = "resolved" in info ? pyStr(info.resolved) : ""
  const archive = TARBALL.exec((resolved.split("#")[0] ?? "").split("?")[0] ?? "")
  if (archive) return (archive[1] ?? "").replace(/%2f/g, "/").replace(/%2F/g, "/")
  if (typeof info.name === "string" && info.name) return info.name
  return key.split("node_modules/").at(-1) ?? key
}

export function check(manifest: Record<string, unknown>, lock: Record<string, unknown>, cfg: Record<string, unknown>) {
  const packages = lock.packages
  if (!isMapping(packages)) return ["the lock file has no `packages` section (lockfileVersion 2 or 3 is required: run npm install with npm 7+)"]
  const installed = new Map<string, Map<string, string[]>>()
  for (const [key, info] of Object.entries(packages)) {
    if (!key || !isMapping(info) || info.link) continue
    const real = name(key, info)
    const versions = installed.get(real) ?? new Map<string, string[]>()
    const version = "version" in info ? pyStr(info.version) : "?"
    versions.set(version, [...(versions.get(version) ?? []), key])
    installed.set(real, versions)
  }
  const problems: string[] = []
  for (const single of strings(cfg.single)) {
    const versions = installed.get(single)
    if (!versions || versions.size === 0) continue
    if (versions.size > 1)
      problems.push(`${single}: ${versions.size} versions installed: ${[...versions].sort(([a], [b]) => compare(a, b)).map(([version, keys]) => `${version} (${keys.length} place(s))`).join(", ")}`)
    const nested = [...versions.values()].flat().filter((key) => key !== `node_modules/${single}`)
    if (nested.length > 0 && versions.size === 1) problems.push(`${single}: installed a second time under ${nested[0]}`)
  }
  for (const real of [...installed.keys()].sort(compare)) {
    if (!strings(cfg.forbidden).some((pattern) => fnmatch(real, pattern))) continue
    const places = [...(installed.get(real)?.values() ?? [])].flat().sort(compare)
    const first = places[0] ?? ""
    problems.push(`${real}: not part of this stack${first.endsWith(`node_modules/${real}`) ? "" : ` (installed as ${first})`}`)
  }
  for (const section of ["dependencies", "devDependencies"])
    for (const [dependency, wanted] of Object.entries(isMapping(manifest[section]) ? manifest[section] : {})) {
      const top = packages[`node_modules/${dependency}`]
      if (top === undefined) problems.push(`${dependency}: in package.json but not in the lock file (run npm install and commit the lock)`)
      else if (/^\d/.test(pyStr(wanted)) && pyStr(isMapping(top) ? top.version : undefined) !== pyStr(wanted))
        problems.push(`${dependency}: package.json says ${pyStr(wanted)}, the lock file has ${pyStr(isMapping(top) ? top.version : undefined)}`)
    }
  return problems
}

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "npm")
  const manifest = cfg.manifest ? String(cfg.manifest) : ""
  const lock = cfg.lock ? String(cfg.lock) : ""
  if (!manifest || !lock) return new GateResult("uistack", false, "catalog.npm.manifest and catalog.npm.lock are not configured")
  if (!cfg.always && !context.changed.includes(manifest) && !context.changed.includes(lock)) return new GateResult("uistack", true, "package manifest unchanged")
  const [manifestFile, lockFile] = [path.join(context.root, manifest), path.join(context.root, lock)]
  if (!isFile(manifestFile)) return new GateResult("uistack", true, "no package manifest yet")
  if (!isFile(lockFile)) return new GateResult("uistack", false, "the lock file is missing", `${lock}: commit the lock file next to ${manifest}`)
  const data = readJson(manifestFile, lockFile)
  if (typeof data === "string") return new GateResult("uistack", false, "package manifest or lock file is not valid JSON", data)
  const problems = check(data[0], data[1], cfg)
  return new GateResult(
    "uistack",
    problems.length === 0,
    problems.length === 0 ? "one coherent set of packages" : "the web UI's packages are not coherent",
    problems.slice(0, 40).join("\n"),
  )
}

/** Both files as JSON, or the parser's message (its wording is the engine's, see differences.md). */
function readJson(...files: string[]): [Record<string, unknown>, Record<string, unknown>] | string {
  try {
    const [first, second] = files.map((file) => JSON.parse(readText(file)) as Record<string, unknown>)
    return [first ?? {}, second ?? {}]
  } catch (error) {
    if (error instanceof SyntaxError) return error.message
    throw error
  }
}

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}

function pyStr(value: unknown): string {
  if (value === true) return "True"
  if (value === false) return "False"
  if (value === null || value === undefined) return "None"
  return String(value)
}

export const GATES = { uistack: gate }
