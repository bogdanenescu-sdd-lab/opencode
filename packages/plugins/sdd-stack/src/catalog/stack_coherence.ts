// Gate `stack`: the technology stack stays one coherent set of versions. Ported from gen-harness
// catalog/stack_coherence.py, which documents catalog.stack: manifest, boms, families, managed, plugins, forbidden,
// forbidden_transitive, tree, one_version, independent, aligned. Checked on the Maven manifest (always) and on a
// verbose dependency tree (when `tree` is configured).

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { fnmatch } from "../glob.js"
import { type Element, find, iter, local, parseXml, XmlError } from "../xml.js"
import { fileLines, isFile, readText, settings, strings } from "./common.js"
import { isMapping } from "../yaml.js"

const COORD = /([A-Za-z0-9_.\-]+):([A-Za-z0-9_.\-]+):([a-z0-9\-]+)(?::([A-Za-z0-9_.\-]+))?:([A-Za-z0-9_.\-]+):(compile|runtime|provided|test|system|import)\b/
const CONFLICT = /omitted for conflict with ([^\s;)]+)/
const MANAGED = /version managed from ([^\s;)]+)/

/** The element tree with namespaces left out, as the Python strips them. */
function strip(element: Element): Element {
  return { tag: local(element.tag), attributes: element.attributes, text: element.text, children: element.children.map(strip) }
}

function text(element: Element, name: string) {
  return (find(element, name)?.text ?? "").trim()
}

function matchesAny(value: string, patterns: string[]) {
  return patterns.some((pattern) => fnmatch(value, pattern))
}

function line(version: string) {
  return version.split(/[.\-]/).slice(0, 2).join(".")
}

export function checkManifest(file: string, cfg: Record<string, unknown>) {
  const parsed = parse(file)
  if (typeof parsed === "string") return [`${cfg.manifest}: not parseable (${parsed})`]
  const root = strip(parsed)
  const problems: string[] = []
  const boms = strings(cfg.boms)
  // The whole file: a Maven profile may import a BOM too.
  const imports = new Map<string, string[]>()
  for (const dep of iter(root, "dependency"))
    if (text(dep, "scope") === "import") {
      const key = `${text(dep, "groupId")}:${text(dep, "artifactId")}`
      imports.set(key, [...(imports.get(key) ?? []), text(dep, "version")])
    }
  // A profile that sets the property again changes the stack.
  const defined = new Map<string, number>()
  for (const properties of iter(root, "properties")) for (const property of properties.children) defined.set(property.tag, (defined.get(property.tag) ?? 0) + 1)
  const expressions = new Set<string>()
  for (const bom of boms) {
    const versions = imports.get(bom) ?? []
    const version = versions[0] ?? ""
    if (versions.length !== 1)
      problems.push(`${bom}: must be imported exactly once in dependencyManagement (found ${versions.length}), Maven profiles included`)
    else if (!/^\$\{[^}]+\}$/.test(version))
      problems.push(`${bom}: its version must be a single property (found '${version}'), so the stack has one place to change it`)
    else {
      expressions.add(version)
      const times = defined.get(version.slice(2, -1)) ?? 0
      if (times > 1) problems.push(`${bom}: the property ${version} is set ${times} times in the file (a profile sets it again); the stack has one version`)
    }
  }
  const families = strings(cfg.families).length > 0 ? strings(cfg.families) : [...new Set([...boms.map((bom) => bom.split(":")[0] ?? ""), ...strings(cfg.aligned)])].sort()
  for (const [bom, versions] of [...imports].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    if (!boms.includes(bom) && matchesAny(bom.split(":")[0] ?? "", families))
      for (const version of versions.filter((item) => !expressions.has(item)))
        problems.push(`${bom}: a second BOM of the stack's family with version '${version}'; it must use the same version expression as ${boms.join(", ")}`)
  const managed = strings(cfg.managed)
  const forbidden = strings(cfg.forbidden)
  for (const dep of iter(root, "dependency")) {
    const [group, artifact, version] = [text(dep, "groupId"), text(dep, "artifactId"), text(dep, "version")]
    if (matchesAny(`${group}:${artifact}`, forbidden)) problems.push(`${group}:${artifact}: not part of this stack`)
    if (version && text(dep, "scope") !== "import" && matchesAny(group, managed))
      problems.push(`${group}:${artifact}: states version '${version}'; versions of this family come from the BOM only`)
  }
  const found = [...iter(root, "plugin")].map((plugin) => [text(plugin, "groupId") || "org.apache.maven.plugins", text(plugin, "artifactId"), text(plugin, "version")])
  const declared = [
    ...[...iter(root, "parent")].map((parent) => ["parent", text(parent, "groupId"), text(parent, "artifactId")]),
    ...found.map(([group, artifact]) => ["plugin", group, artifact]),
    ...[...iter(root, "extension")].map((extension) => ["build extension", text(extension, "groupId"), text(extension, "artifactId")]),
  ]
  for (const [what, group, artifact] of declared)
    if (matchesAny(`${group}:${artifact}`, forbidden)) problems.push(`${group}:${artifact}: not part of this stack (declared as ${what})`)
  for (const [plugin, bom] of Object.entries(isMapping(cfg.plugins) ? cfg.plugins : {})) {
    const want = (imports.get(String(bom)) ?? [""])[0] ?? ""
    const colon = plugin.indexOf(":")
    const [wantGroup, wantArtifact] = colon === -1 ? [plugin, ""] : [plugin.slice(0, colon), plugin.slice(colon + 1)]
    for (const [group, artifact, version] of found) {
      if (artifact !== wantArtifact) continue
      if (group !== wantGroup) problems.push(`plugin ${group}:${artifact}: this stack uses ${plugin} only`)
      // An entry without a version takes it from pluginManagement.
      else if (version && version !== want) problems.push(`plugin ${plugin}: version '${version}' must be the same expression as ${bom} ('${want}')`)
    }
  }
  return problems
}

export function checkTree(file: string, cfg: Record<string, unknown>) {
  const resolved = new Map<string, Map<string, string>>()
  const asked: [string, string, string, string][] = []
  const arrives = new Set<string>()
  for (const entry of fileLines(readText(file))) {
    const match = COORD.exec(entry)
    if (!match) continue
    const [group, artifact, version] = [match[1] ?? "", match[2] ?? "", match[5] ?? ""]
    if (matchesAny(`${group}:${artifact}`, strings(cfg.forbidden_transitive))) arrives.add(`${group}:${artifact}`)
    if (matchesAny(`${group}:${artifact}`, strings(cfg.independent))) continue
    const conflict = CONFLICT.exec(entry)
    const managed = MANAGED.exec(entry)
    if (conflict) {
      asked.push([group, artifact, version, conflict[1] ?? ""])
      continue
    }
    if (managed) asked.push([group, artifact, managed[1] ?? "", version])
    if (!entry.includes("omitted for")) {
      const versions = resolved.get(group) ?? new Map<string, string>()
      if (!versions.has(version)) versions.set(version, artifact)
      resolved.set(group, versions)
    }
  }
  const sorted = <T,>(items: [string, T][]) => items.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const problems = [...arrives]
    .sort()
    .map((name) => `${name}: not part of this stack, and a dependency brings it in - exclude it, or use a library made for this stack (the tree file shows which one)`)
  for (const [group, versions] of sorted([...resolved]))
    if (matchesAny(group, strings(cfg.one_version)) && versions.size > 1)
      problems.push(`${group}: ${versions.size} versions in the stack: ${sorted([...versions]).map(([version, artifact]) => `${version} (e.g. ${artifact})`).join(", ")}`)
  const seen = new Set<string>()
  for (const [group, artifact, wanted, got] of asked) {
    const key = `${group}\u0000${artifact}\u0000${wanted}`
    if (matchesAny(group, strings(cfg.aligned)) && line(wanted) !== line(got) && !seen.has(key)) {
      seen.add(key)
      problems.push(`${group}:${artifact}: a library in the stack was built for ${wanted}, the stack runs ${got} - use the release of that library made for this version`)
    }
  }
  return problems
}

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "stack")
  if (!cfg.manifest) return new GateResult("stack", false, "catalog.stack.manifest is not configured")
  const manifest = path.join(context.root, String(cfg.manifest))
  if (!isFile(manifest)) return new GateResult("stack", true, "no manifest yet")
  const problems = checkManifest(manifest, cfg)
  if (cfg.tree) {
    const tree = path.join(context.root, String(cfg.tree))
    if (!isFile(tree)) problems.push(`${cfg.tree}: dependency tree not found - the gate before this one must produce it`)
    else problems.push(...checkTree(tree, cfg))
  }
  return new GateResult(
    "stack",
    problems.length === 0,
    problems.length === 0 ? "one coherent stack" : "the stack is not coherent",
    problems.slice(0, 40).join("\n"),
  )
}

/** The root element, or the reader's message when the file is not well-formed XML. */
function parse(file: string): Element | string {
  try {
    return parseXml(readText(file))
  } catch (error) {
    if (error instanceof XmlError) return error.message
    throw error
  }
}

export const GATES = { stack: gate }
