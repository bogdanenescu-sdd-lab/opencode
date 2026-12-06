// Gate `pinned`: changed dependency manifests pin exact versions (reproducible builds). Ported from gen-harness
// catalog/pinned_dependencies.py, which describes the rules for requirements*.txt, pyproject.toml, package.json,
// pom.xml, Dockerfiles and Gradle build files. The port adds NuGet (ST-3): project files and Directory.Packages.props.

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { pyMatch, pyRegex } from "../pyregex.js"
import { isFile, readText, splitLines } from "./common.js"

type Finding = [number, string]

const EXACT = /^v?\d+(\.\d+){0,3}([.-][0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/
const COMMIT = /[@#][0-9a-f]{7,40}\b/
const LOCAL = ["file:", "link:", "workspace:", "portal:"]

/** Is this requirement line pinned? */
function requirement(raw: string) {
  const spec = (raw.split(";")[0] ?? "").trim()
  if (spec.startsWith("git+") || spec.startsWith("http://") || spec.startsWith("https://") || spec.includes(" @ ")) return COMMIT.test(spec)
  const match = /==\s*([^\s,;]+)\s*$/.exec(spec)
  if (!match || (match[1] ?? "").includes("*")) return false
  return !/[<>~!]=|[<>]/.test(spec.split("==")[0] ?? "")
}

function requirements(text: string): Finding[] {
  return splitLines(text).flatMap((line, index) => {
    const spec = (line.split(" #")[0] ?? "").trim()
    return spec && !spec.startsWith("#") && !spec.startsWith("-") && !requirement(spec) ? [[index + 1, spec] as Finding] : []
  })
}

function pyproject(text: string): Finding[] {
  const lists = [...text.matchAll(pyRegex("(?ms)^\\s*dependencies\\s*=\\s*\\[(.*?)\\]", "g"))].flatMap((match) => {
    const body = match[1] ?? ""
    const start = (match.index ?? 0) + match[0].indexOf("[") + 1
    const base = text.slice(0, start).split("\n").length
    return [...body.matchAll(/["']([^"']+)["']/g)]
      .filter((item) => !requirement(item[1] ?? ""))
      .map((item) => [base + body.slice(0, item.index).split("\n").length - 1, item[1] ?? ""] as Finding)
  })
  let section = ""
  const poetry = splitLines(text).flatMap((line, index) => {
    if (line.trim().startsWith("[")) {
      section = strip(line.trim(), "[]")
      return []
    }
    const match = /^\s*([\w.-]+)\s*=\s*["']([^"']+)["']/.exec(line)
    const inPoetry = /^tool\.poetry\..*dependencies$/.test(section)
    return match && inPoetry && match[1] !== "python" && !EXACT.test(match[2] ?? "") ? [[index + 1, `${match[1]} = ${match[2]}`] as Finding] : []
  })
  return [...lists, ...poetry]
}

function npmVersion(raw: unknown): boolean {
  const version = pyStr(raw).trim()
  if (LOCAL.some((prefix) => version.startsWith(prefix))) return true
  if (version.startsWith("npm:")) return npmVersion(version.slice(version.lastIndexOf("@") + 1))
  if (/^(git\+|git:|github:|gitlab:|bitbucket:|https?:)/.test(version) || /^[\w.-]+\/[\w.-]+(#|$)/.test(version)) return COMMIT.test(version)
  return EXACT.test(version) && !/(^|\.)[xX*]($|\.)/.test(version)
}

/** `name -> version` pairs of a dependency section; `overrides` may nest. */
function npmEntries(node: unknown, prefix = ""): [string, unknown][] {
  if (!node || typeof node !== "object" || Array.isArray(node)) return []
  return Object.entries(node).flatMap(([name, value]) =>
    value && typeof value === "object" && !Array.isArray(value) ? npmEntries(value, `${prefix}${name} > `) : [[`${prefix}${name}`, value] as [string, unknown]],
  )
}

function packageJson(text: string): Finding[] {
  const data = JSON.parse(text) as Record<string, unknown>
  return ["dependencies", "devDependencies", "optionalDependencies", "overrides", "resolutions"].flatMap((section) =>
    npmEntries(data[section])
      // An override that points at another entry.
      .filter(([name, version]) => !name.endsWith(".") && !pyStr(version).startsWith("$"))
      .filter(([, version]) => !npmVersion(version))
      .map(([name, version]) => [0, `${section}: ${name}: ${pyStr(version)}`] as Finding),
  )
}

const UNPINNED = /SNAPSHOT|LATEST|RELEASE|^[[(]/
const POM_TOKEN = /<(\/?)(dependency|plugin|parent|extension)>|<version>\s*([\s\S]*?)\s*<\/version>/g

/** A version with the properties of the same file filled in (a property defined elsewhere stays as written). */
function pomValue(value: string, text: string) {
  const blocks = [...text.matchAll(/<properties>([\s\S]*?)<\/properties>/g)].map((match) => match[1] ?? "").join(" ")
  const properties = new Map([...blocks.matchAll(/<([\w.-]+)>\s*([^<]*?)\s*<\/\1>/g)].map((match) => [match[1] ?? "", match[2] ?? ""]))
  let out = value
  // A property may name another.
  for (let round = 0; round < 5; round++) out = out.replace(/\$\{([^}]+)\}/g, (whole, name: string) => properties.get(name) ?? whole)
  return out
}

/** Versions of dependencies and plugins only; a version held in a property of the same file is judged by its value. */
function pom(raw: string): Finding[] {
  const text = raw.replace(/<!--[\s\S]*?-->/g, (comment) => "\n".repeat(comment.split("\n").length - 1))
  const lineOf = (body: string, at: number) => body.slice(0, at).split("\n").length
  const found: Finding[] = []
  let depth = 0
  for (const match of text.matchAll(POM_TOKEN)) {
    if (match[2]) depth += match[1] ? -1 : 1
    else if (depth > 0 && UNPINNED.test(pomValue(match[3] ?? "", text))) {
      const held = pomValue(match[3] ?? "", text)
      found.push([lineOf(text, match.index ?? 0), (match[3] ?? "") + (held === match[3] ? "" : ` (= ${held})`)])
    }
  }
  // A parent may manage plugin versions; that file is judged itself.
  if (/<parent>/.test(text)) return found
  const managed = /<pluginManagement>([\s\S]*?)<\/pluginManagement>/.exec(text)
  const known = new Set(managed ? [...(managed[1] ?? "").matchAll(/<plugin>[\s\S]*?<artifactId>\s*([^<\s]+)\s*<\/artifactId>[\s\S]*?<version>/g)].map((match) => match[1]) : [])
  const body = text.replace(/<pluginManagement>[\s\S]*?<\/pluginManagement>/g, (block) => "\n".repeat(block.split("\n").length - 1))
  for (const match of body.matchAll(/<plugin>([\s\S]*?)<\/plugin>/g)) {
    const own = (match[1] ?? "").replace(/<(dependencies|executions|configuration)>[\s\S]*?<\/\1>/g, "")
    const artifact = /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/.exec(own)
    if (artifact && !own.includes("<version>") && !known.has(artifact[1])) found.push([lineOf(body, match.index ?? 0), `plugin ${artifact[1]} has no version`])
  }
  return found
}

function dockerfile(text: string): Finding[] {
  const stages = new Set<string>()
  return splitLines(text).flatMap((line, index) => {
    const match = pyMatch(pyRegex("(?i)^\\s*FROM\\s+(?:--\\S+\\s+)*(\\S+)(?:\\s+AS\\s+(\\S+))?"), line)
    if (!match) return []
    const image = match[1] ?? ""
    const own = (match[2] ?? "").toLowerCase()
    if (match[2]) stages.add(own)
    const earlierStage = stages.has(image.toLowerCase()) && image.toLowerCase() !== own
    if (image.toLowerCase() === "scratch" || earlierStage || image.includes("$")) return []
    const name = image.split("/").at(-1) ?? ""
    const colon = name.indexOf(":")
    const tag = colon === -1 ? "" : (name.slice(colon + 1).split("@")[0] ?? "")
    return !image.includes("@sha256:") && (!tag || tag === "latest") ? [[index + 1, `base image ${image}`] as Finding] : []
  })
}

function gradle(text: string): Finding[] {
  return splitLines(text).flatMap((line, index) =>
    [...(line.split("//")[0] ?? "").matchAll(/["'][\w.-]+:[\w.-]+:([^"'@]+)(?:@\w+)?["']/g)]
      .filter((match) => /\+|^latest\.|^[[(]|SNAPSHOT/.test(match[1] ?? ""))
      .map((match) => [index + 1, strip(match[0], "\"'")] as Finding),
  )
}

/**
 * NuGet: `PackageReference`, `PackageVersion` (central package management) and `GlobalPackageReference` versions,
 * as an attribute (`Version`, `VersionOverride`) or a child element. A plain version or `[x.y.z]` is pinned (the lock
 * file and locked restore keep what it resolves to); a floating `*` or a range is not. `$(Name)` is judged by the
 * value of the property in the same file; one held elsewhere is left to that file.
 */
function nuget(raw: string): Finding[] {
  const text = raw.replace(/<!--[\s\S]*?-->/g, (comment) => "\n".repeat(comment.split("\n").length - 1))
  const properties = new Map([...text.matchAll(/<([\w.-]+)>\s*([^<]*?)\s*<\/\1>/g)].map((match) => [match[1] ?? "", match[2] ?? ""]))
  const value = (raw: string) => raw.replace(/\$\(([\w.-]+)\)/g, (whole, name: string) => properties.get(name) ?? whole)
  const lineOf = (at: number) => text.slice(0, at).split("\n").length
  const pinned = (version: string) => /\$\(/.test(version) || EXACT.test(version) || /^\[[^,\]]+\]$/.test(version)
  const found: Finding[] = []
  for (const match of text.matchAll(/<(PackageReference|PackageVersion|GlobalPackageReference)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g)) {
    const attributes = match[2] ?? ""
    const name = /\b(?:Include|Update)\s*=\s*"([^"]*)"/.exec(attributes)?.[1] ?? "?"
    const versions = [
      ...[...attributes.matchAll(/\b(?:Version|VersionOverride)\s*=\s*"([^"]*)"/g)].map((item) => item[1] ?? ""),
      ...[...(match[4] ?? "").matchAll(/<(?:Version|VersionOverride)>\s*([^<]*?)\s*<\/(?:Version|VersionOverride)>/g)].map((item) => item[1] ?? ""),
    ]
    for (const version of versions) {
      const held = value(version.trim())
      if (!pinned(held)) found.push([lineOf(match.index ?? 0), `${name} ${version}${held === version ? "" : ` (= ${held})`}`])
    }
  }
  return found
}

function checker(rel: string) {
  const base = path.basename(rel)
  if (/^requirements.*\.txt$/.test(base)) return requirements
  if (base === "pyproject.toml") return pyproject
  if (base === "package.json") return packageJson
  if (base === "pom.xml") return pom
  if (/^(dockerfile|containerfile)(\..+)?$|.+\.dockerfile$/i.test(base)) return dockerfile
  if (base === "build.gradle" || base === "build.gradle.kts") return gradle
  if (/\.(cs|fs|vb)proj$|\.props$|\.targets$/.test(base)) return nuget
  return undefined
}

export function gate(context: GateContext) {
  const bad = context.changed.flatMap((rel) => {
    const file = path.join(context.root, rel)
    const check = checker(rel)
    if (!check || !isFile(file)) return []
    // A manifest that is not valid JSON is reported, not a crash of the harness (gen-harness catches ValueError).
    try {
      return check(readText(file)).map(([line, what]) => `${rel}:${line}: not pinned: ${what}`)
    } catch (error) {
      if (error instanceof SyntaxError) return [`${rel}: not parseable`]
      throw error
    }
  })
  return new GateResult("pinned", bad.length === 0, bad.length > 0 ? "unpinned dependencies" : "dependencies pinned", bad.slice(0, 30).join("\n"))
}

/** Python's str() of a JSON value. */
function pyStr(value: unknown): string {
  if (value === true) return "True"
  if (value === false) return "False"
  if (value === null || value === undefined) return "None"
  if (Array.isArray(value)) return `[${value.map((item) => (typeof item === "string" ? `'${item}'` : pyStr(item))).join(", ")}]`
  return String(value)
}

/** Python's str.strip(chars). */
function strip(text: string, chars: string) {
  let start = 0
  let end = text.length
  while (start < end && chars.includes(text.charAt(start))) start++
  while (end > start && chars.includes(text.charAt(end - 1))) end--
  return text.slice(start, end)
}

export const GATES = { pinned: gate }
