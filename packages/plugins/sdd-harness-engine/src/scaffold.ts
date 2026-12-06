// `sdd-harness init`: creates the project-side files of a new project; nothing that exists is overwritten without
// --force. Ported from gen-harness scaffold.py.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { ConfigError, ENGINE_DIR, loadConfig, loadProfile, PROJECT_FILE, profilePath, STACKS_DIR } from "./config.js"
import { ContextBuilder } from "./context.js"
import { enforced, lockPath, writeLock } from "./governance.js"
import { isMapping, readYaml } from "./yaml.js"

export const TEMPLATES = path.join(ENGINE_DIR, "templates", "workspace")
const GITIGNORE_LINES = [".harness/state/", ".harness/handover.md", "04_build/runs/", ".env"]
/** What to do when no model is given and OpenCode has none configured. */
export const NO_MODEL =
  "no model: pass --model <provider>/<model>, or set `model` in your OpenCode configuration (`opencode models` lists the ones you can use)"

/**
 * The model OpenCode is configured with for this folder (`model` in its configuration; the last source that sets it
 * wins), or "" when none is. The engine names no model of its own (sdd-harness/BACKLOG.md, HX-18).
 */
export function configuredModel(root: string, binary = "opencode") {
  // Without OpenCode installed there is no configured model; spawning a missing command would throw.
  if (!Bun.which(binary)) return ""
  const done = Bun.spawnSync([binary, "debug", "config", "--standalone"], { cwd: root, stdout: "pipe", stderr: "ignore", timeout: 60_000 })
  if (done.exitCode !== 0) return ""
  const sources: unknown = (() => {
    try {
      return JSON.parse(done.stdout.toString())
    } catch {
      return []
    }
  })()
  return (Array.isArray(sources) ? sources : [])
    .map((source) => (isMapping(source) && isMapping(source.info) ? source.info.model : undefined))
    .filter((model): model is string => typeof model === "string" && model.trim() !== "")
    .at(-1) ?? ""
}

/** destination in the project -> template file. The numbered folders are the stages of the workspace. */
const LAYOUT: Record<string, string> = {
  [PROJECT_FILE]: "project.yaml",
  "CONTEXT.md": "CONTEXT.md",
  "_reference/rules.md": "rules.md",
  "01_requirements/CONTEXT.md": "requirements.md",
  "02_specs/CONTEXT.md": "specs.md",
  "03_backlog/CONTEXT.md": "backlog.md",
  "03_backlog/backlog.yaml": "backlog.yaml",
  "04_build/CONTEXT.md": "build.md",
  "05_verify/CONTEXT.md": "verify.md",
  ".harness/Makefile.inc": "Makefile.inc",
}
const KEEP = ["01_requirements/input", "01_requirements/output", "02_specs/input", "02_specs/output", "05_verify/output", "_reference/rules"]

function fill(text: string, values: Record<string, string>) {
  return text.replace(/@@(\w+)@@/g, (whole, name: string) => values[name] ?? whole)
}

/**
 * destination -> source file of what the stack profile adds (`scaffold.files`): rules, architecture test templates,
 * boundary configuration. A source is relative to the folder of the profile that names it (`<profile>/` next to
 * `<profile>.yaml`; `profile/` in a stack package), so a stack that `extends: generic` still gets generic's files.
 */
async function profileFiles(profile: string, root: string, stacksDir: string, seen: string[] = []): Promise<Record<string, string>> {
  const file = await profilePath(profile, root, stacksDir)
  if (seen.includes(file)) throw new ConfigError(`profile cycle: ${[...seen, file].join(" -> ")}`)
  const data = await readYaml(file)
  const parents = typeof data.extends === "string" ? [data.extends] : Array.isArray(data.extends) ? data.extends.map(String) : []
  const inherited = await parents.reduce<Promise<Record<string, string>>>(
    async (merged, parent) => ({ ...(await merged), ...(await profileFiles(parent, path.dirname(file), stacksDir, [...seen, file])) }),
    Promise.resolve({}),
  )
  const assets = file.replace(/\.yaml$/, "")
  const own = Object.entries(section(section(data, "scaffold"), "files")).map(([dest, src]) => {
    // `../<folder>/...` is what profiles side by side share.
    const full = path.normalize(path.join(assets, String(src)))
    if (!existsSync(full)) throw new ConfigError(`profile ${profile}: scaffold file ${src} not found in ${assets}`)
    return [dest, full]
  })
  return { ...inherited, ...Object.fromEntries(own) }
}

export async function initProject(
  root: string,
  profile: string,
  name: string,
  pkg = "",
  force = false,
  model = "",
  stacksDir = STACKS_DIR,
) {
  // Fails early on an unknown profile.
  await profilePath(profile, root, stacksDir)
  if (!name.trim()) throw new ConfigError("--name is required")
  if (!model.trim()) throw new ConfigError(NO_MODEL)
  const values = { profile, name, package: pkg, package_path: pkg.replaceAll(".", "/"), model }
  const written: string[] = []
  const sources: Record<string, string> = {
    ...Object.fromEntries(Object.entries(LAYOUT).map(([rel, template]) => [rel, path.join(TEMPLATES, template)])),
    // The stack's rules and templates replace the neutral ones.
    ...(await profileFiles(profile, root, stacksDir)),
  }
  for (const [rel, src] of Object.entries(sources)) {
    const dest = path.join(root, rel)
    if (existsSync(dest) && !force) continue
    mkdirSync(path.dirname(dest), { recursive: true })
    writeFileSync(dest, fill(readFileSync(src, "utf8"), values))
    written.push(rel)
  }
  for (const rel of KEEP) {
    mkdirSync(path.join(root, rel), { recursive: true })
    const keep = path.join(root, rel, ".gitkeep")
    if (!existsSync(keep)) writeFileSync(keep, "")
  }
  const ignore = path.join(root, ".gitignore")
  const have = existsSync(ignore) ? readFileSync(ignore, "utf8").split(/\r\n|\r|\n/) : []
  if (have.at(-1) === "") have.pop()
  // What the stack's tools write.
  const stack = section(await loadProfile(profile, root, stacksDir), "scaffold").ignore
  const add = [...GITIGNORE_LINES, ...(Array.isArray(stack) ? stack.map(String) : [])].filter((line) => !have.includes(line))
  if (add.length > 0) {
    appendFileSync(ignore, `${have.length > 0 && have.at(-1) ? "\n" : ""}${add.join("\n")}\n`)
    written.push(".gitignore")
  }
  const agents = path.join(root, "AGENTS.md")
  if (force || !existsSync(agents)) {
    // The identity every attempt gets, rendered from the identity template and the rules just written.
    writeFileSync(agents, new ContextBuilder(root, await loadConfig(root, { stacksDir })).identity())
    written.push("AGENTS.md")
  }
  const cfg = await loadConfig(root, { stacksDir })
  // The person who sets the project up approves its first set of rules.
  if (enforced(cfg) && (force || !existsSync(path.join(root, lockPath(cfg))))) written.push(writeLock(root, cfg, "sdd-harness init"))
  return written
}

function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}
