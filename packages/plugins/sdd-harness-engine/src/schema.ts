// Configuration schema. defaults/engine.yaml lists every key with its default; a key that is not there, or a value of
// another shape than its default, is an error. Mappings that are empty in the defaults, and the ones named in OPEN,
// take any key (they are name -> value tables filled by profiles and projects).

import { isMapping } from "./yaml.js"

const OPEN = new Set(["ladder", "model_verify", "gates.reporter", "backlog_rules.defaults", "backlog_rules.kind_paths", "roles"])
const ROLE = new Set(["name", "role", "topics", "model"])
const LADDER_STEP = new Set(["mode", "reset", "turns_factor", "model"])
const PREFLIGHT_ITEM = new Set(["name", "cmd", "optional"])
const LAYOUT_ROLE = ["pattern", "role"]

export function kind(value: unknown) {
  if (typeof value === "boolean") return "bool"
  if (typeof value === "number") return "number"
  if (typeof value === "string") return "text"
  if (Array.isArray(value)) return "list"
  if (isMapping(value)) return "mapping"
  if (value === null || value === undefined) return "empty"
  return typeof value
}

export function unknownAndMistyped(cfg: Record<string, unknown>, defaults: Record<string, unknown>, path = ""): string[] {
  return Object.entries(cfg).flatMap(([key, value]) => {
    if (key.startsWith("_")) return []
    const here = path ? `${path}.${key}` : key
    if (!(key in defaults)) return [`unknown setting \`${here}\` (see defaults/engine.yaml for every key)`]
    const fallback = defaults[key]
    if (kind(value) !== kind(fallback)) return [`\`${here}\` must be a ${kind(fallback)}, not a ${kind(value)}`]
    if (isMapping(fallback) && isMapping(value) && Object.keys(fallback).length > 0 && !OPEN.has(here))
      return unknownAndMistyped(value, fallback, here)
    return []
  })
}

/** Checks of list items that have a fixed shape. */
export function items(cfg: Record<string, unknown>) {
  const ladder = Object.entries(mapping(cfg.ladder)).flatMap(([name, steps]) => {
    if (!Array.isArray(steps)) return [`\`ladder.${name}\` must be a list of steps`]
    return steps.flatMap((step) => {
      const extra = isMapping(step) ? Object.keys(step).filter((key) => !LADDER_STEP.has(key)) : ["(not a mapping)"]
      return extra.length > 0 ? [`ladder.${name}: unknown step setting(s) ${list(extra.sort())}`] : []
    })
  })
  const roles = Object.entries(mapping(cfg.roles)).flatMap(([name, spec]) =>
    isMapping(spec) && Object.keys(spec).every((key) => ROLE.has(key)) && String(spec.role ?? "").trim()
      ? []
      : [`roles.${name}: a role has \`role\` (who it is) and may have name, topics, model; got ${show(spec)}`],
  )
  const layout = asList(mapping(cfg.layout).roles).flatMap((role) =>
    isMapping(role) &&
    Object.keys(role).sort().join() === LAYOUT_ROLE.join() &&
    Object.values(role).every((value) => typeof value === "string" && value)
      ? []
      : [`layout.roles: each entry is {role: <name>, pattern: <path pattern>}; got ${show(role)}`],
  )
  const preflight = asList(cfg.preflight).flatMap((check) =>
    isMapping(check) && Object.keys(check).every((key) => PREFLIGHT_ITEM.has(key)) && check.name && check.cmd
      ? []
      : [`preflight: each check needs \`name\` and \`cmd\` (optional: \`optional\`); got ${show(check)}`],
  )
  return [...ladder, ...roles, ...layout, ...preflight]
}

function mapping(value: unknown) {
  return isMapping(value) ? value : {}
}

function asList(value: unknown) {
  return Array.isArray(value) ? value : []
}

function list(values: string[]) {
  return `[${values.map((value) => `'${value}'`).join(", ")}]`
}

function show(value: unknown) {
  return JSON.stringify(value)
}
