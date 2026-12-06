// Test-result readers: a reporter turns a test run into counts of tests, failures, errors and skipped tests. Ported
// from gen-harness reporters.py.
//
//   junit-xml     reads JUnit-style XML reports (Maven surefire, pytest --junitxml, vitest, jest-junit, ...). Test cases
//                 are counted (the `tests="..."` attribute only when a report lists none). With `suites: classes`
//                 every report must belong to a test file of the project and no class may be reported twice, so a
//                 test cannot add a report of its own to reach the required number.
//   output-regex  parses the command output with one regex per counter. The last match counts (`combine: last`): a
//                 line a test prints before the runner's own summary changes nothing. `combine: sum` adds them all.
//   trx           reads the Visual Studio test results `dotnet test --logger trx` writes (added by the port, ST-3): each
//                 `UnitTestResult` is a test, counted by its outcome. With `suites: classes` every test class must be a
//                 test file of the project (`<Class>.cs`) and no class may be reported by two files.
//   none          no counts; the `tests` gate then trusts the exit code and `min_tests` is not checked.

import { readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { pyRegex } from "./pyregex.js"
import { files as globFiles } from "./trace.js"
import { type Element, iter, local, parseXml, XmlError } from "./xml.js"
import { isMapping } from "./yaml.js"

export type Counts = Record<"tests" | "failures" | "errors" | "skipped", number>

const KEYS = ["tests", "failures", "errors", "skipped"] as const
const CHILD = { failures: "failure", errors: "error", skipped: "skipped" } as const

export interface Reporter {
  readonly wantsTestFiles: boolean
  /** Forget old results so only the next run is counted. */
  clear(root: string): void
  counts(root: string, output: string): Counts | undefined
  /** Why the results of the last run cannot be believed (nothing: they can). */
  problems(root: string, testFiles: string[]): string[]
}

export function make(cfg: unknown): Reporter {
  const settings = isMapping(cfg) ? cfg : {}
  const kind = String(settings.type ?? "none")
  if (kind === "junit-xml") return junit(String(settings.glob), String(settings.suites ?? ""))
  if (kind === "trx") return trx(String(settings.glob), String(settings.suites ?? ""))
  if (kind === "output-regex") return outputRegex(isMapping(settings.patterns) ? settings.patterns : {}, String(settings.combine ?? "last"))
  if (kind === "none") return { wantsTestFiles: false, clear: () => {}, counts: () => undefined, problems: () => [] }
  throw new Error(`unknown reporter type '${kind}'`)
}

function junit(pattern: string, suites: string): Reporter {
  const files = (root: string) => globFiles(root, pattern)
  const read = (root: string) => {
    const found: [string, Element][] = []
    const unreadable: string[] = []
    for (const file of files(root)) {
      const node = parse(path.join(root, file))
      if (!node) {
        unreadable.push(file)
        continue
      }
      const all = node.tag === "testsuite" ? [node] : [...iter(node, "testsuite")]
      const chosen = node.tag !== "testsuites" || !node.attributes.tests ? all : [node]
      found.push(...chosen.map((suite) => [file, suite] as [string, Element]))
    }
    return { found, unreadable }
  }
  return {
    wantsTestFiles: suites === "classes",
    clear: (root) => files(root).forEach((file) => rmSync(path.join(root, file), { force: true })),
    counts(root) {
      const total: Counts = { tests: 0, failures: 0, errors: 0, skipped: 0 }
      for (const [, suite] of read(root).found) {
        const cases = [...iter(suite, "testcase")]
        total.tests += cases.length > 0 ? cases.length : attribute(suite, "tests")
        // A report whose summary and test cases disagree: the worse counts.
        for (const [key, child] of Object.entries(CHILD) as [keyof typeof CHILD, string][])
          total[key] += Math.max(attribute(suite, key), cases.filter((item) => item.children.some((node) => node.tag === child)).length)
      }
      return total
    },
    problems(root, testFiles) {
      const { found, unreadable } = read(root)
      const out = unreadable.map((file) => `${file}: the report is not readable`)
      if (suites !== "classes") return out
      const known = new Set(testFiles.map((file) => path.parse(file).name))
      const seen = new Map<string, string>()
      for (const [file, suite] of found) {
        const name = suite.attributes.name ?? ""
        const short = (name.split(".").at(-1) ?? "").split("$")[0] ?? ""
        if (!known.has(short)) out.push(`${file}: reports '${name}', which is no test file of the project`)
        else if (seen.has(name)) out.push(`${file}: reports '${name}' a second time (also ${seen.get(name)})`)
        if (!seen.has(name)) seen.set(name, file)
      }
      return out
    },
  }
}

/** A .trx outcome -> the counter it adds to; Passed counts only as a test. */
const TRX: Record<string, keyof Counts | undefined> = {
  Failed: "failures",
  Error: "errors",
  Timeout: "errors",
  Aborted: "errors",
  NotExecuted: "skipped",
  Inconclusive: "skipped",
  Pending: "skipped",
  NotRunnable: "skipped",
  Disconnected: "errors",
  Warning: "failures",
}

function trx(pattern: string, suites: string): Reporter {
  const files = (root: string) => globFiles(root, pattern)
  const named = (element: Element, tag: string) => [...iter(element)].filter((node) => local(node.tag) === tag)
  const read = (root: string) => {
    const found: [string, Element][] = []
    const unreadable: string[] = []
    for (const file of files(root)) {
      const node = parse(path.join(root, file))
      if (node && local(node.tag) === "TestRun") found.push([file, node])
      else unreadable.push(file)
    }
    return { found, unreadable }
  }
  return {
    wantsTestFiles: suites === "classes",
    clear: (root) => files(root).forEach((file) => rmSync(path.join(root, file), { force: true })),
    counts(root) {
      const total: Counts = { tests: 0, failures: 0, errors: 0, skipped: 0 }
      for (const [, run] of read(root).found)
        for (const result of named(run, "UnitTestResult")) {
          total.tests += 1
          const counter = TRX[result.attributes.outcome ?? ""]
          if (counter) total[counter] += 1
        }
      return total
    },
    problems(root, testFiles) {
      const { found, unreadable } = read(root)
      const out = unreadable.map((file) => `${file}: the report is not readable`)
      if (suites !== "classes") return out
      const known = new Set(testFiles.map((file) => path.parse(file).name))
      const seen = new Map<string, string>()
      for (const [file, run] of found)
        for (const name of new Set(named(run, "TestMethod").map((method) => method.attributes.className ?? ""))) {
          const short = (name.split(".").at(-1) ?? "").split("+")[0] ?? ""
          if (!known.has(short)) out.push(`${file}: reports '${name}', which is no test file of the project`)
          else if (seen.has(name)) out.push(`${file}: reports '${name}' a second time (also ${seen.get(name)})`)
          if (!seen.has(name)) seen.set(name, file)
        }
      return out
    },
  }
}

function outputRegex(patterns: Record<string, unknown>, combine: string): Reporter {
  const compiled = Object.entries(patterns)
    .filter(([key]) => (KEYS as readonly string[]).includes(key))
    .map(([key, value]) => [key, pyRegex(String(value), "gm")] as [keyof Counts, RegExp])
  return {
    wantsTestFiles: false,
    clear: () => {},
    counts(_, output) {
      const total: Counts = { tests: 0, failures: 0, errors: 0, skipped: 0 }
      for (const [key, regex] of compiled) {
        const found = [...output.matchAll(regex)].map((match) => Number.parseInt(match[1] ?? "0", 10))
        total[key] = combine === "sum" ? found.reduce((sum, value) => sum + value, 0) : (found.at(-1) ?? 0)
      }
      return total
    },
    problems: () => [],
  }
}

function parse(file: string) {
  // A report that is not well-formed XML is unreadable, not an error of the harness.
  try {
    return parseXml(readFileSync(file, "utf8"))
  } catch (error) {
    if (error instanceof XmlError) return undefined
    throw error
  }
}

/** int(float(value)) as gen-harness reads a count attribute; anything else is 0. */
function attribute(element: Element, key: string) {
  const raw = (element.attributes[key] ?? "0").trim().replace(/(\d)_(?=\d)/g, "$1") || "0"
  const value = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(raw) ? Number(raw) : Number.NaN
  return Number.isFinite(value) ? Math.trunc(value) : 0
}
