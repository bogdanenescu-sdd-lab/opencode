// Gate `dotnet`: a .NET solution stays one coherent set of versions (added by the port for the .NET stack, ST-3).
//
//   * Central package management: `Directory.Packages.props` turns it on (`ManagePackageVersionsCentrally`) and holds
//     every version; no project states a `Version` or `VersionOverride` of its own.
//   * One target framework: every project targets `framework` (its own `TargetFramework`, or the one of
//     `Directory.Build.props`); none targets several (`TargetFrameworks`).
//   * Lock files: restore writes them (`RestorePackagesWithLockFile`), every project has its `packages.lock.json`, and
//     a lock agrees with the central versions and the framework, so what was tested is what is restored.
//   * Packages that are not part of the stack (`forbidden`, fnmatch on the package id) are refused.
//
// catalog.dotnet: {root: app, framework: net10.0, forbidden: ["Testcontainers*"]}

import { readdirSync } from "node:fs"
import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { fnmatch } from "../glob.js"
import { isFile, readText, settings, strings } from "./common.js"

const SKIP = new Set(["bin", "obj", "node_modules", ".git", "TestResults"])

export function check(root: string, cfg: Record<string, unknown>) {
  const base = path.join(root, String(cfg.root ?? "."))
  const framework = String(cfg.framework ?? "")
  const forbidden = strings(cfg.forbidden)
  const show = (file: string) => path.relative(root, file)
  const problems: string[] = []
  const central = path.join(base, "Directory.Packages.props")
  if (!isFile(central)) return [`${show(central)}: missing - the versions of all packages live there (central package management)`]
  const props = withoutComments(readText(central))
  if (property(props, "ManagePackageVersionsCentrally")?.toLowerCase() !== "true")
    problems.push(`${show(central)}: ManagePackageVersionsCentrally must be true`)
  const versions = new Map(
    [...props.matchAll(/<PackageVersion\b([^>]*?)\/?>/g)].map((match) => [
      (attribute(match[1] ?? "", "Include") ?? "").toLowerCase(),
      attribute(match[1] ?? "", "Version") ?? "",
    ]),
  )
  for (const id of versions.keys()) if (forbidden.some((glob) => fnmatch(id, glob.toLowerCase()))) problems.push(`${id}: not part of this stack`)
  const build = path.join(base, "Directory.Build.props")
  const shared = isFile(build) ? withoutComments(readText(build)) : ""
  const projects = projectFiles(base)
  if (projects.length === 0) return [...problems, `${show(base)}: no project file`]
  for (const file of projects) {
    const text = withoutComments(readText(file))
    for (const match of text.matchAll(/<PackageReference\b([^>]*?)(\/>|>([\s\S]*?)<\/PackageReference>)/g)) {
      const id = attribute(match[1] ?? "", "Include") ?? "?"
      if (attribute(match[1] ?? "", "Version") !== undefined || attribute(match[1] ?? "", "VersionOverride") !== undefined || /<Version(Override)?>/.test(match[3] ?? ""))
        problems.push(`${show(file)}: ${id} states its own version; versions live in Directory.Packages.props only`)
      if (forbidden.some((glob) => fnmatch(id.toLowerCase(), glob.toLowerCase()))) problems.push(`${show(file)}: ${id}: not part of this stack`)
    }
    if (property(text, "TargetFrameworks") !== undefined || property(shared, "TargetFrameworks") !== undefined)
      problems.push(`${show(file)}: targets several frameworks (TargetFrameworks); the stack has one`)
    const target = property(text, "TargetFramework") ?? property(shared, "TargetFramework")
    if (framework && target !== framework) problems.push(`${show(file)}: targets '${target ?? "nothing"}', the stack runs ${framework}`)
    const locked = (property(text, "RestorePackagesWithLockFile") ?? property(shared, "RestorePackagesWithLockFile"))?.toLowerCase() === "true"
    if (!locked) problems.push(`${show(file)}: RestorePackagesWithLockFile must be true (in Directory.Build.props), so restore keeps a lock file`)
    const lock = path.join(path.dirname(file), "packages.lock.json")
    if (!isFile(lock)) {
      problems.push(`${show(lock)}: missing - restore writes it; commit it`)
      continue
    }
    problems.push(...lockProblems(show(lock), readText(lock), versions, framework))
  }
  return problems
}

export function gate(context: GateContext) {
  const problems = check(context.root, settings(context.cfg, "dotnet"))
  return new GateResult("dotnet", problems.length === 0, problems.length > 0 ? "the .NET solution is not one coherent stack" : "one coherent .NET stack", problems.slice(0, 30).join("\n"))
}

export const GATES = { dotnet: gate }

/** The direct dependencies a lock file resolved, against the central versions; the framework it was made for. */
function lockProblems(file: string, text: string, versions: Map<string, string>, framework: string) {
  const parsed: unknown = (() => {
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  })()
  const targets = isRecord(parsed) && isRecord(parsed.dependencies) ? parsed.dependencies : undefined
  if (!targets) return [`${file}: not a readable lock file`]
  const problems: string[] = []
  for (const [target, dependencies] of Object.entries(targets)) {
    if (framework && target.split("/")[0] !== framework) problems.push(`${file}: made for ${target}, the stack runs ${framework} - restore again`)
    if (!isRecord(dependencies)) continue
    for (const [id, info] of Object.entries(dependencies)) {
      if (!isRecord(info) || info.type !== "Direct" && info.type !== "CentralTransitive") continue
      const wanted = versions.get(id.toLowerCase())
      const resolved = String(info.resolved ?? "")
      if (wanted !== undefined && strip(wanted) !== resolved)
        problems.push(`${file}: ${id} resolved to ${resolved}, Directory.Packages.props says ${wanted} - restore again`)
    }
  }
  return problems
}

function projectFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : projectFiles(path.join(folder, entry.name))
    return /\.(cs|fs|vb)proj$/.test(entry.name) ? [path.join(folder, entry.name)] : []
  })
}

function property(text: string, name: string) {
  return new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(text)?.[1]
}

function attribute(attributes: string, name: string) {
  return new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(attributes)?.[1]
}

function withoutComments(text: string) {
  return text.replace(/<!--[\s\S]*?-->/g, "")
}

/** `[1.2.3]` names the same version as `1.2.3`. */
function strip(version: string) {
  return version.replace(/^\[([^,\]]+)\]$/, "$1")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
