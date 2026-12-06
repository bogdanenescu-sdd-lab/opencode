// Layered configuration: engine defaults -> stack profile(s) -> project file.
//
// Merge rules: mappings merge recursively; any other value in the later layer replaces the earlier one; a key written
// with a trailing `+` (e.g. `preflight+:`) appends its list to the list of the earlier layer instead of replacing it.
// A profile may `extends:` other profiles (a name or a list); the project selects its profile with `profile:`.
// A profile name is resolved as a path relative to the project (or to the extending profile), then as an installed
// stack: a sibling package `sdd-stack-<name>` holding `profile.yaml`.

import path from "node:path"
import { readdirSync } from "node:fs"
import { items, unknownAndMistyped } from "./schema.js"
import { ConfigError, isMapping, readYaml } from "./yaml.js"

export { ConfigError } from "./yaml.js"

export const ENGINE_DIR = path.join(import.meta.dir, "..")
export const PROJECT_FILE = path.join(".harness", "project.yaml")
/** Where installed stacks live: the folder that holds this engine package and its `sdd-stack-*` siblings. */
export const STACKS_DIR = path.join(ENGINE_DIR, "..")

const MODES = new Set(["implement", "fix", "diagnose", "split", "test-first"])
export const BUILTIN_GATES = new Set(["scope", "locked", "nostub", "size", "headings", "red", "tests", "hastests", "layout"])
// The model always runs through OpenCode; `fake` replays recorded patches in dry runs.
const ADAPTERS = ["opencode"]

export type Config = Record<string, unknown> & { _project_file: string }

export interface LoadOptions {
  readonly configFile?: string
  readonly overrides?: Record<string, unknown>
  readonly stacksDir?: string
}

/** The effective configuration of the project in `root`. */
export async function loadConfig(root: string, options: LoadOptions = {}) {
  const defaults = await readYaml(path.join(ENGINE_DIR, "defaults", "engine.yaml"))
  const file = options.configFile ?? path.join(root, PROJECT_FILE)
  const project = (await Bun.file(file).exists()) ? await readYaml(file) : {}
  if (Object.keys(project).length === 0 && !options.configFile)
    throw new ConfigError(`${PROJECT_FILE} not found in ${root} - run \`sdd-harness init\` there`)
  const stacks = options.stacksDir ?? STACKS_DIR
  const profiled = project.profile
    ? deepMerge(defaults, await loadProfile(String(project.profile), root, stacks))
    : structuredClone(defaults)
  const merged = deepMerge(deepMerge(profiled, project), options.overrides ?? {})
  const cfg: Config = { ...merged, _project_file: file }
  const shape = [...unknownAndMistyped(cfg, defaults), ...items(cfg)]
  const problems = shape.length > 0 ? shape : check(cfg)
  if (problems.length > 0) throw new ConfigError(`configuration invalid:\n  ${problems.join("\n  ")}`)
  return cfg
}

/**
 * `pending`: both sides are profiles of one `extends` chain, not yet laid over the engine defaults. A `key+` that finds
 * no list to append to stays a `key+` (and collects the later layers' items), so it appends to the defaults' list
 * later instead of replacing it; a plain `key` drops an earlier pending `key+`.
 */
export function deepMerge(base: unknown, over: unknown, pending = false): Record<string, unknown> {
  if (!isMapping(base) || !isMapping(over)) return structuredClone(over) as Record<string, unknown>
  return Object.entries(over).reduce<Record<string, unknown>>(
    (out, [key, value]) => {
      if (key.endsWith("+")) {
        const name = key.slice(0, -1)
        if (pending && !(name in out)) {
          const earlier = out[key] ?? []
          if (!Array.isArray(earlier) || !Array.isArray(value))
            throw new ConfigError(`\`${key}\` appends lists, but \`${name}\` or the value is not a list`)
          return { ...out, [key]: [...earlier, ...structuredClone(value)] }
        }
        const previous = out[name] ?? []
        if (!Array.isArray(previous) || !Array.isArray(value))
          throw new ConfigError(`\`${key}\` appends lists, but \`${name}\` or the value is not a list`)
        return { ...out, [name]: [...previous, ...structuredClone(value)] }
      }
      const rest = pending ? Object.fromEntries(Object.entries(out).filter(([earlier]) => earlier !== `${key}+`)) : out
      if (isMapping(rest[key]) && isMapping(value)) return { ...rest, [key]: deepMerge(rest[key], value, pending) }
      return { ...rest, [key]: structuredClone(value) }
    },
    structuredClone(base),
  )
}

export function listProfiles(stacksDir = STACKS_DIR) {
  return readdirSync(stacksDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("sdd-stack-"))
    .filter((entry) => Bun.file(path.join(stacksDir, entry.name, "profile.yaml")).size > 0)
    .map((entry) => entry.name.slice("sdd-stack-".length))
    .sort()
}

export async function profilePath(name: string, root: string, stacksDir = STACKS_DIR) {
  const candidates = [
    path.resolve(root, name),
    path.join(stacksDir, `sdd-stack-${name.replace(/\.yaml$/, "")}`, "profile.yaml"),
  ]
  for (const candidate of candidates) if (await Bun.file(candidate).exists()) return candidate
  throw new ConfigError(`unknown profile '${name}' (installed: ${listProfiles(stacksDir).join(", ") || "none"})`)
}

export async function loadProfile(
  name: string,
  root: string,
  stacksDir = STACKS_DIR,
  seen: string[] = [],
): Promise<Record<string, unknown>> {
  const file = await profilePath(name, root, stacksDir)
  if (seen.includes(file)) throw new ConfigError(`profile cycle: ${[...seen, file].join(" -> ")}`)
  const { extends: parents, ...data } = await readYaml(file)
  const names = typeof parents === "string" ? [parents] : Array.isArray(parents) ? parents.map(String) : []
  const inherited = await names.reduce<Promise<Record<string, unknown>>>(
    async (merged, parent) =>
      deepMerge(await merged, await loadProfile(parent, path.dirname(file), stacksDir, [...seen, file]), true),
    Promise.resolve({}),
  )
  return deepMerge(inherited, data, true)
}

/** Structural checks that give a clear message instead of a failure in the middle of a run. */
export function check(cfg: Record<string, unknown>) {
  const need = {
    backlog: "text",
    state_dir: "text",
    runs_dir: "text",
    gates: "mapping",
    ladder: "mapping",
    model: "mapping",
    adapters: "mapping",
    isolation: "mapping",
    context: "mapping",
    git: "mapping",
    project: "mapping",
    ci: "mapping",
  }
  const missing = Object.entries(need)
    .filter(([key, shape]) => (shape === "text" ? typeof cfg[key] !== "string" : !isMapping(cfg[key])))
    .map(([key, shape]) => `\`${key}\` must be a ${shape === "text" ? "str" : "dict"}`)
  if (missing.length > 0) return missing

  const ladder = section(cfg, "ladder")
  const gates = section(cfg, "gates")
  const model = section(cfg, "model")
  const isolation = section(cfg, "isolation")
  const sandbox = section(cfg, "sandbox")
  const commands = section(gates, "commands")
  const pluginGates = new Set(strings(gates.plugin_gates))
  const adapter = String(model.adapter ?? "")
  const preflight = new Set(asList(cfg.preflight).map((item) => (isMapping(item) ? item.name : undefined)))

  return [
    ...(Array.isArray(ladder.default) && ladder.default.length > 0 ? [] : ["`ladder.default` must be a non-empty list of steps"]),
    ...Object.entries(ladder).flatMap(([name, steps]) =>
      asList(steps)
        .filter((step) => !MODES.has(String(mapping(step).mode)))
        .map((step) => `ladder.${name}: unknown mode ${quote(mapping(step).mode)}`),
    ),
    ...(section(cfg, "project").name ? [] : ["`project.name` is required"]),
    ...Object.entries(section(section(cfg, "backlog_rules"), "gate_profiles")).flatMap(([name, list]) =>
      strings(list)
        .filter((gate) => !BUILTIN_GATES.has(gate) && !(gate in commands) && !pluginGates.has(gate))
        .map((gate) => `backlog_rules.gate_profiles.${name}: gate '${gate}' has no command (add it to gates.commands)`),
    ),
    ...([...ADAPTERS, "fake"].includes(adapter) ? [] : [`\`model.adapter\` must be opencode or fake (got ${quote(model.adapter)})`]),
    ...(["worktree", "in-place"].includes(String(isolation.mode ?? "worktree")) ? [] : ["`isolation.mode` must be worktree or in-place"]),
    ...(["symlink", "copy"].includes(String(isolation.link_mode ?? "symlink")) ? [] : ["`isolation.link_mode` must be symlink or copy"]),
    ...(sandbox.command && !String(sandbox.command).includes("{cmd}")
      ? ["`sandbox.command` must contain {cmd} (the command to run inside the sandbox)"]
      : []),
    ...(["", "auto", "seatbelt", "bwrap"].includes(String(sandbox.preset ?? "")) ? [] : ["`sandbox.preset` is one of auto, seatbelt, bwrap (or empty)"]),
    ...(strings(sandbox.apply_to).every((item) => item === "gates" || item === "model") ? [] : ["`sandbox.apply_to` may list gates and model"]),
    ...(["forbid", "allow"].includes(String(gates.red_errors ?? "forbid")) ? [] : ["`gates.red_errors` must be forbid or allow"]),
    ...modelProblems(cfg, adapter),
    ...Object.entries(section(gates, "requires")).flatMap(([gate, needed]) =>
      strings(needed)
        .filter((name) => !preflight.has(name))
        .map((name) => `gates.requires.${gate}: no preflight check named '${name}'`),
    ),
    ...(section(cfg, "ci").enabled && !["gitlab", "github"].includes(String(section(cfg, "ci").backend))
      ? ["`ci.backend` must be gitlab or github when ci.enabled"]
      : []),
  ]
}

/** Every model a project names is written as OpenCode writes it, `<provider>/<model>`; preflight asks OpenCode for it. */
function modelProblems(cfg: Record<string, unknown>, adapter: string) {
  const model = section(cfg, "model")
  if (model.allow_alias || !ADAPTERS.includes(adapter)) return []
  const planning = section(cfg, "planning")
  const planner = String(planning.adapter || adapter)
  if (!ADAPTERS.includes(planner)) return [`\`planning.adapter\` must be opencode (got ${quote(planner)})`]
  const named = [
    ["model.name", model.name ?? ""],
    ...Object.entries(section(cfg, "ladder")).flatMap(([name, steps]) =>
      asList(steps).flatMap((step, index) => (mapping(step).model ? [[`ladder.${name}[${index}].model`, mapping(step).model]] : [])),
    ),
    ...Object.entries(section(cfg, "roles")).flatMap(([name, spec]) =>
      mapping(spec).model ? [[`roles.${name}.model`, mapping(spec).model]] : [],
    ),
    ...Object.entries(section(section(cfg, "backlog_rules"), "kind_defaults")).flatMap(([name, fields]) =>
      mapping(fields).model ? [[`backlog_rules.kind_defaults.${name}.model`, mapping(fields).model]] : [],
    ),
  ]
  const advice = "(or set model.allow_alias: true)"
  const plan = planning.model ? modelProblem(String(planning.model)) : ""
  return [
    ...(plan ? [`\`planning.model\`: ${plan} ${advice}`] : []),
    ...named.flatMap(([where, name]) => {
      const why = modelProblem(String(name))
      return why ? [`\`${where}\`: ${why} ${advice}`] : []
    }),
  ]
}

/**
 * OpenCode names a model `<provider>/<model>`. Whether it has the model is asked in preflight; the engine itself knows
 * no model and no rule about model names (sdd-harness/BACKLOG.md, HX-18).
 */
export function modelProblem(name: string) {
  if (!name.trim()) return "a model name is required"
  if (!name.includes("/")) return `'${name}' must be written <provider>/<model>, as \`opencode models\` lists it`
  return ""
}

/** Every model the configuration names: the main one, ladder steps, roles, kinds and planning. */
export function namedModels(cfg: Record<string, unknown>) {
  const planning = section(cfg, "planning")
  return [
    String(section(cfg, "model").name ?? ""),
    ...Object.values(section(cfg, "ladder")).flatMap((steps) => asList(steps).map((step) => String(mapping(step).model ?? ""))),
    ...Object.values(section(cfg, "roles")).map((spec) => String(mapping(spec).model ?? "")),
    ...Object.values(section(section(cfg, "backlog_rules"), "kind_defaults")).map((fields) => String(mapping(fields).model ?? "")),
    String(planning.model ?? ""),
  ].filter((name) => name.trim() !== "")
}

function section(cfg: Record<string, unknown>, key: string) {
  return mapping(cfg[key])
}

function mapping(value: unknown) {
  return isMapping(value) ? value : {}
}

function asList(value: unknown) {
  return Array.isArray(value) ? value : []
}

function strings(value: unknown) {
  return asList(value).map(String)
}

function quote(value: unknown) {
  return value === undefined || value === null ? "None" : `'${String(value)}'`
}
