// Gate `coverage`: the lines a task changed are covered by tests, read from the report the test command produced: an
// lcov file (`catalog.coverage.lcov`), a JaCoCo XML report (`catalog.coverage.jacoco`) or a Cobertura XML report
// (`catalog.coverage.cobertura`, as coverlet writes for .NET; added by the port, ST-3). A changed source file must be
// in the report; files that hold no code to run are left out. Ported from gen-harness catalog/changed_line_coverage.py,
// which describes the rules.
//
// catalog.coverage: {lcov: coverage/lcov.info, min: 80}  or  {jacoco: app/target/jacoco-report/jacoco.xml, min: 80}

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { matches } from "../glob.js"
import { findAll, iter, parseXml, XmlError } from "../xml.js"
import { isMapping } from "../yaml.js"
import { isFile, readText, settings, strings } from "./common.js"

type Coverage = Map<string, Map<number, number>>

export function changedLines(root: string, checkpoint: string, rel: string) {
  const diff = Bun.spawnSync(["git", "diff", "-U0", checkpoint, "--", rel], { cwd: root }).stdout.toString()
  const lines = new Set<number>()
  for (const match of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number.parseInt(match[1] ?? "0", 10)
    const count = match[2] === undefined ? 1 : Number.parseInt(match[2], 10)
    for (let line = start; line < start + count; line++) lines.add(line)
  }
  return lines
}

export function parseLcov(file: string): Coverage {
  const data: Coverage = new Map()
  let current: Map<number, number> | undefined
  for (const raw of readText(file).split("\n")) {
    const line = raw.trim()
    if (line.startsWith("SF:")) {
      const name = line.slice(3)
      current = data.get(name) ?? new Map()
      data.set(name, current)
    } else if (line.startsWith("DA:") && current) {
      const [number = "", hits = ""] = line.slice(3).split(/,(.*)/s)
      current.set(pyInt(number), pyInt(hits.split(",")[0] ?? ""))
    }
  }
  return data
}

/** `package/path/File.java` -> {line: covered instructions}. A line counts as covered when any instruction ran. */
export function parseJacoco(file: string): Coverage {
  const data: Coverage = new Map()
  for (const pack of iter(parseXml(readText(file)), "package"))
    for (const source of findAll(pack, "sourcefile")) {
      const name = `${pack.attributes.name ?? ""}/${source.attributes.name ?? ""}`.replace(/^\/+/, "")
      const lines = data.get(name) ?? new Map<number, number>()
      data.set(name, lines)
      for (const line of findAll(source, "line")) lines.set(pyInt(line.attributes.nr ?? "0"), pyInt(line.attributes.ci ?? "0"))
    }
  return data
}

/**
 * Cobertura: `<class filename="...">` with `<line number hits>`, the file name relative to a `<source>` folder (or
 * absolute). A file of several classes is one file: a line counts as run when any class ran it.
 */
export function parseCobertura(file: string): Coverage {
  const data: Coverage = new Map()
  for (const item of iter(parseXml(readText(file)), "class")) {
    const name = (item.attributes.filename ?? "").replaceAll("\\", "/")
    if (!name) continue
    const lines = data.get(name) ?? new Map<number, number>()
    data.set(name, lines)
    for (const line of iter(item, "line")) {
      const number = pyInt(line.attributes.number ?? "0")
      lines.set(number, Math.max(lines.get(number) ?? 0, pyInt(line.attributes.hits ?? "0")))
    }
  }
  return data
}

function isSource(rel: string, cfg: Record<string, unknown>, known: Set<string>, tests: string[]) {
  if (matches(rel, tests) || matches(rel, strings(cfg.exempt))) return false
  if (strings(cfg.sources).length > 0) return matches(rel, strings(cfg.sources))
  return known.has(path.extname(rel))
}

/** Files a coverage tool leaves out because nothing in them runs. */
function noCode(file: string) {
  const base = path.basename(file)
  if (base === "package-info.java" || base === "module-info.java" || base.endsWith(".d.ts")) return true
  const text = readText(file).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")
  if (base.endsWith(".java")) return /\binterface\s+\w+/.test(text) && !/\b(class|enum|record|default|static)\b/.test(text)
  if (base.endsWith(".cs")) return /\binterface\s+\w+/.test(text) && !/\b(class|struct|enum|record|static)\b/.test(text)
  if (base.endsWith(".ts") || base.endsWith(".tsx")) return !/\b(function|class|const|let|var|enum)\b|=>/.test(text)
  return false
}

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "coverage")
  const kind = cfg.jacoco ? "jacoco" : cfg.cobertura ? "cobertura" : "lcov"
  const configured = cfg[kind] ? String(cfg[kind]) : ""
  const report = path.join(context.root, configured)
  if (!configured || !isFile(report)) return new GateResult("coverage", false, `${kind} report not found - the test command must produce it`, configured)
  const read = readReport(report, kind)
  if (typeof read === "string") return new GateResult("coverage", false, `${kind} report is not readable`, read)
  if (read.size === 0) return new GateResult("coverage", false, `the ${kind} report names no file - the tests must run with coverage on`, configured)
  const known = new Set([...read.keys()].map((key) => path.extname(key)).filter(Boolean))
  const gates = isMapping(context.cfg.gates) ? context.cfg.gates : {}
  const tests = strings(gates.test_globs)
  let total = 0
  let hit = 0
  const misses: string[] = []
  const unmeasured: string[] = []
  for (const rel of context.changed) {
    // lcov names files by an absolute or build-relative path, JaCoCo by package path: match either way round.
    const fileCoverage = [...read].find(([key]) => key === rel || key.endsWith(`/${rel}`) || rel.endsWith(`/${key}`))?.[1]
    const file = path.join(context.root, rel)
    const lines = isFile(file) ? changedLines(context.root, context.checkpoint || "HEAD", rel) : new Set<number>()
    if (!fileCoverage) {
      if (lines.size > 0 && isSource(rel, cfg, known, tests) && !noCode(file)) unmeasured.push(`${rel}: not in the coverage report - no test loads this file`)
      continue
    }
    for (const line of lines) {
      if (!fileCoverage.has(line)) continue
      total++
      if ((fileCoverage.get(line) ?? 0) > 0) hit++
      else misses.push(`${rel}:${line}`)
    }
  }
  const percent = total === 0 ? 100 : (100 * hit) / total
  const need = Number(cfg.min ?? 80)
  if (unmeasured.length > 0)
    return new GateResult("coverage", false, `${unmeasured.length} changed source file(s) are not measured by the tests`, [...unmeasured, ...misses].slice(0, 30).join("\n"))
  return new GateResult("coverage", percent >= need, `changed-line coverage ${roundHalfEven(percent)}% (need ${roundHalfEven(need)}%)`, misses.slice(0, 30).join("\n"))
}

function readReport(file: string, kind: string): Coverage | string {
  try {
    return kind === "jacoco" ? parseJacoco(file) : kind === "cobertura" ? parseCobertura(file) : parseLcov(file)
  } catch (error) {
    if (error instanceof XmlError || error instanceof ValueError) return error.message
    throw error
  }
}

class ValueError extends Error {}

/** Python's int() of a decimal string; anything else is a ValueError, as in gen-harness. */
function pyInt(text: string) {
  const trimmed = text.trim()
  if (!/^[+-]?\d+$/.test(trimmed.replaceAll("_", ""))) throw new ValueError(`invalid literal for int() with base 10: '${text}'`)
  return Number.parseInt(trimmed.replaceAll("_", ""), 10)
}

/** Python's f"{value:.0f}": an exact half goes to the even number. */
function roundHalfEven(value: number) {
  const floor = Math.floor(value)
  const fraction = value - floor
  if (fraction !== 0.5) return value.toFixed(0)
  return String(floor % 2 === 0 ? floor : floor + 1)
}

export const GATES = { coverage: gate }
