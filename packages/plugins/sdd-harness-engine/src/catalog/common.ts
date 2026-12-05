// What the bundled gates share: the settings of a gate under `catalog.<name>`, and files read the way gen-harness's
// Python read them, so that line numbers and line endings match.

import { existsSync, readFileSync, statSync } from "node:fs"
import { isMapping } from "../yaml.js"

export function settings(cfg: Record<string, unknown>, name: string) {
  const catalog = isMapping(cfg.catalog) ? cfg.catalog : {}
  const own = catalog[name]
  return isMapping(own) ? own : {}
}

export function isFile(file: string) {
  return existsSync(file) && statSync(file).isFile()
}

/** A text file as Python reads it in text mode: \r\n and \r become \n. */
export function readText(file: string) {
  return readFileSync(file, "utf8").replace(/\r\n?/g, "\n")
}

/** The lines of a text as Python iterates a file: each keeps its \n, the last one may have none. */
export function fileLines(text: string) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/** Python's str.splitlines() for text read in text mode. */
export function splitLines(text: string) {
  const lines = text.split("\n")
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines
}

export function strings(value: unknown) {
  return Array.isArray(value) ? value.map(String) : []
}

/** A list written the way Python prints one: ['a', 'b']. */
export function pyList(items: string[]) {
  return `[${items.map((item) => `'${item}'`).join(", ")}]`
}
