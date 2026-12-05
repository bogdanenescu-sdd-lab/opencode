// The built-in file checks behind the gates `scope`, `locked`, `nostub`, `size`, `hastests` and `headings`. Each is a
// pure function of the changed files and the configuration; none runs a command. Ported from gen-harness checks.py.

import { existsSync, lstatSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { matches } from "./glob.js"
import { read } from "./trace.js"

/** [ok, summary, detail], as gen-harness's checks return it. */
export type Check = [boolean, string, string]

/**
 * Every change is a file the gates can read. A folder with a git repository of its own (or a submodule) shows up as
 * one entry: nothing inside it would be checked and only a link to it would be committed. A name with a control
 * character (a line break, a tab) cannot be listed or reported safely.
 */
export function readable(root: string, changed: string[]): Check {
  const folder = (rel: string) => {
    const full = path.join(root, rel)
    return rel.endsWith("/") || (existsSync(full) && lstatSync(full).isDirectory())
  }
  const nested = changed.filter(folder)
  const odd = changed.filter((file) => [...file].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))
  if (nested.length > 0)
    return [
      false,
      "a folder with a git repository of its own cannot be part of a task",
      `${nested.join("\n")}\nRemove the \`.git\` inside it (or the submodule): the files must be plain files of this repository.`,
    ]
  if (odd.length > 0) return [false, "file names with control characters (line break, tab) are not accepted", odd.map(pyRepr).join("\n")]
  return [true, "every change is a readable file", ""]
}

export function scope(paths: string[], changed: string[]): Check {
  const outside = changed.filter((file) => !matches(file, paths))
  if (outside.length > 0) return [false, "files changed outside allowed paths", `${outside.join("\n")}\nAllowed:\n${paths.join("\n")}`]
  return [true, `${changed.length} file(s) within scope`, ""]
}

export function locked(lockedChanged: string[]): Check {
  if (lockedChanged.length > 0) return [false, "locked files were modified (they are fixed by the spec)", lockedChanged.join("\n")]
  return [true, "locked files untouched", ""]
}

export function nostub(root: string, changed: string[], forbidden: RegExp[], extensions: string[]): Check {
  const hits = changed.flatMap((rel) => {
    const full = path.join(root, rel)
    if (!isFile(full) || !extensions.some((extension) => rel.endsWith(extension))) return []
    return lines(read(full)).flatMap((line, index) =>
      forbidden.some((pattern) => pattern.test(line)) ? [`${rel}:${index + 1}: ${[...line.trim()].slice(0, 120).join("")}`] : [],
    )
  })
  if (hits.length > 0) return [false, "placeholder/disabled code found", hits.slice(0, 40).join("\n")]
  return [true, "no placeholders", ""]
}

export function size(root: string, changed: string[], limits: Record<string, number>): Check {
  const over = changed.flatMap((rel) => {
    const limit = limits[path.extname(rel).replace(/^\./, "")]
    const full = path.join(root, rel)
    if (!limit || !isFile(full)) return []
    const count = lines(read(full)).length
    return count > limit ? [`${rel}: ${count} lines > ${limit} (split it)`] : []
  })
  if (over.length > 0) return [false, "files exceed size limit", over.join("\n")]
  return [true, "file sizes ok", ""]
}

export function hastests(changed: string[], testGlobs: string[]): Check {
  if (testGlobs.length === 0) return [false, "gates.test_globs is empty - the stack profile must say what a test file is", ""]
  if (changed.some((file) => matches(file, testGlobs))) return [true, "task adds or changes tests", ""]
  return [false, "no test file added or changed - every behaviour needs a test", ""]
}

const SKIP_FOLDERS = new Set([".git", "node_modules", "target", "build", "dist", ".venv", "venv", "__pycache__"])

/** The test files of the checkout (what `gates.test_globs` matches), build output apart. */
export function testFiles(root: string, testGlobs: string[]): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) return SKIP_FOLDERS.has(entry.name) ? [] : walk(rel)
      return matches(rel, testGlobs) ? [rel] : []
    })
  return walk("")
}

export function headings(root: string, required: string[]): Check {
  const missing = required.flatMap((item) => {
    const index = item.indexOf("::")
    const rel = index === -1 ? item : item.slice(0, index)
    const heading = index === -1 ? "" : item.slice(index + 2)
    const full = path.join(root, rel)
    if (!isFile(full)) return [`${rel}: file missing`]
    const text = read(full)
    return [
      ...(heading && !new RegExp(`^#{1,6} ${heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m").test(text)
        ? [`${rel}: heading '${heading}' missing`]
        : []),
      ...(text.trim().length < 400 ? [`${rel}: document too short`] : []),
    ]
  })
  if (missing.length > 0) return [false, "document structure incomplete", missing.join("\n")]
  return [true, "document structure ok", ""]
}

/** The lines of a file as Python reads them in text mode (universal newlines: \r\n, \r and \n all end a line). */
function lines(text: string) {
  const parts = text.split(/\r\n|\r|\n/)
  return parts.at(-1) === "" ? parts.slice(0, -1) : parts
}

function isFile(file: string) {
  return existsSync(file) && statSync(file).isFile()
}

/** Python's repr() of a string with control characters, as gen-harness lists such names. */
function pyRepr(text: string) {
  const escaped = [...text]
    .map((char) => {
      const code = char.charCodeAt(0)
      if (char === "\\") return "\\\\"
      if (char === "'") return "\\'"
      if (char === "\n") return "\\n"
      if (char === "\t") return "\\t"
      if (char === "\r") return "\\r"
      return code < 32 || code === 127 ? `\\x${code.toString(16).padStart(2, "0")}` : char
    })
    .join("")
  return `'${escaped}'`
}
