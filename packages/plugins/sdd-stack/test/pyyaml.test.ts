import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { safeDump } from "../src/pyyaml.js"

// What PyYAML's safe_dump(sort_keys=False, allow_unicode=True) wrote for each sample (script/record-yaml-samples.py).
// "$ref:NAME" is the object shared[NAME], the same object at each place, as PyYAML saw it.
interface Sample {
  data: unknown
  shared: Record<string, unknown>
  expected: string
}

const SAMPLES: Sample[] = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "yaml-dump", "samples.json"), "utf8"))

function build(value: unknown, shared: Record<string, unknown>, made: Map<string, unknown>): unknown {
  if (typeof value === "string" && value.startsWith("$ref:")) {
    const name = value.slice(5)
    if (!made.has(name)) made.set(name, build(shared[name], shared, made))
    return made.get(name)
  }
  if (Array.isArray(value)) return value.map((item) => build(item, shared, made))
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, build(item, shared, made)]))
  return value
}

describe("safeDump", () => {
  test.each(SAMPLES.map((sample, index) => [index, sample] as const))("%d writes what PyYAML wrote", (_index, sample) => {
    expect(safeDump(build(sample.data, sample.shared, new Map()))).toBe(sample.expected)
  })
})
