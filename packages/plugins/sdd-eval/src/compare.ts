// Where two snapshots differ, as `path: expected X, got Y` lines; and a scenario's deliberate differences.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

/** A difference the port makes on purpose: where, what gen-harness wrote, what the port writes, and why. */
export interface Deliberate {
  readonly baseline: unknown
  readonly port: unknown
  readonly reason: string
}

export function differences(expected: unknown, actual: unknown, at = "$"): { path: string; baseline: unknown; port: unknown }[] {
  if (JSON.stringify(expected) === JSON.stringify(actual)) return []
  if (Array.isArray(expected) && Array.isArray(actual))
    return Array.from({ length: Math.max(expected.length, actual.length) }, (_, index) => differences(expected[index], actual[index], `${at}[${index}]`)).flat()
  if (isObject(expected) && isObject(actual))
    return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort().flatMap((key) => differences(expected[key], actual[key], `${at}.${key}`))
  return [{ path: at, baseline: expected, port: actual }]
}

/** scenarios/<name>/port.json: the differences the port makes on purpose in this scenario, by path. */
export function deliberate(scenario: string): Record<string, Deliberate> {
  const file = path.join(scenario, "port.json")
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}
