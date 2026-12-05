// Gate `cipipeline`: changed GitLab CI/CD pipeline files are sound and safe before a runner ever sees them. Ported from
// gen-harness catalog/gitlab_ci.py, which describes every check: stages, jobs with something to run, pinned images,
// no secret in `variables`, no `allow_failure` in strict stages, deploy jobs with an environment and production started
// by a person, pinned includes, no download piped into a shell; optionally GitLab's own CI lint (`remote_lint`).
//
// catalog.gitlab_ci: {files, main, required_stages, strict_stages, deploy_stages, manual_environments, remote_lint}

import path from "node:path"
import * as failures from "../failures.js"
import { GateResult, type GateContext } from "../gates.js"
import { matches } from "../glob.js"
import { isMapping, parseYaml11 } from "../yaml.js"
import { isFile, readText, settings, strings } from "./common.js"

const RESERVED = new Set(["stages", "variables", "default", "include", "workflow", "image", "services", "cache", "before_script", "after_script", "pages", "spec"])
const SECRET_KEY = /(password|passwd|secret|token|api[_-]?key|private[_-]?key|credential)/i
const PIPE_TO_SHELL = /(curl|wget)\b[^|\n]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/

/** Image names in an `image:` or `services:` value (a string, a mapping with `name`, or a list of either). */
function images(value: unknown) {
  return (Array.isArray(value) ? value : [value])
    .map((item) => (isMapping(item) ? item.name : item))
    .filter((name): name is string => typeof name === "string" && name !== "")
}

function pinned(image: string) {
  if (image.includes("@sha256:")) return true
  const tail = image.split("/").at(-1) ?? ""
  if (!tail.includes(":")) return false
  const tag = tail.slice(tail.lastIndexOf(":") + 1)
  return tag !== "latest" && tag !== ""
}

function lines(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).flatMap((item) => (Array.isArray(item) ? lines(item) : typeof item === "string" ? [item] : []))
}

export function checkFile(data: unknown, rel: string, cfg: Record<string, unknown>, isMain: boolean) {
  if (!isMapping(data)) return [`${rel}: a pipeline file is a mapping of settings and jobs`]
  const problems: string[] = []
  const stages = Array.isArray(data.stages) ? data.stages.map(String) : undefined
  if (isMain) {
    if (!stages) problems.push(`${rel}: \`stages\` must list the stages of the pipeline, in order`)
    const missing = ("required_stages" in cfg ? strings(cfg.required_stages) : ["build", "test"]).filter((stage) => !(stages ?? []).includes(stage))
    if (stages && missing.length > 0) problems.push(`${rel}: required stage(s) missing: ${missing.join(", ")}`)
  }
  const defaults = isMapping(data.default) ? data.default.image : undefined
  for (const [where, value] of [["image", data.image], ["default.image", defaults], ["services", data.services]] as const)
    for (const image of images(value || [])) if (!pinned(image)) problems.push(`${rel}: ${where} '${image}' is not pinned to a version or digest`)
  problems.push(...secrets(rel, "variables", data.variables))
  const include = data.include || []
  for (const item of Array.isArray(include) ? include : [include]) {
    if (isMapping(item) && item.project && !item.ref) problems.push(`${rel}: include of project '${String(item.project)}' is not pinned to a \`ref\``)
    if ((isMapping(item) && item.remote) || (typeof item === "string" && item.startsWith("http")))
      problems.push(`${rel}: remote includes are not allowed; include a pinned project file`)
  }
  const strict = "strict_stages" in cfg ? strings(cfg.strict_stages) : ["test", "security"]
  const deploy = "deploy_stages" in cfg ? strings(cfg.deploy_stages) : ["deploy", "release"]
  const manualEnvironments = "manual_environments" in cfg ? strings(cfg.manual_environments) : ["prod*", "live*"]
  for (const [name, job] of Object.entries(data)) {
    if (RESERVED.has(name) || !isMapping(job)) continue
    const template = name.startsWith(".")
    if (!template && !["script", "trigger", "extends", "run"].some((key) => key in job)) problems.push(`${rel}: job '${name}' has nothing to run (script, trigger or extends)`)
    const stage = job.stage
    if (!template && stages && stage !== undefined && stage !== null && !stages.includes(String(stage)))
      problems.push(`${rel}: job '${name}' uses stage '${pyStr(stage)}', which \`stages\` does not list`)
    for (const key of ["image", "services"])
      for (const image of images(job[key] || [])) if (!pinned(image)) problems.push(`${rel}: job '${name}': image '${image}' is not pinned to a version or digest`)
    problems.push(...secrets(rel, `job '${name}' variables`, job.variables))
    if (job.allow_failure === true && strict.includes(String(stage))) problems.push(`${rel}: job '${name}' in stage '${pyStr(stage)}' may not \`allow_failure\``)
    if (deploy.includes(String(stage)) && !template && !truthy(job.environment)) problems.push(`${rel}: deploy job '${name}' must name its \`environment\``)
    const environment = environmentOf(job)
    if (environment && matches(environment.toLowerCase(), manualEnvironments) && !manual(job))
      problems.push(`${rel}: job '${name}' deploys to '${environment}' and must be started by a person (\`when: manual\`)`)
    for (const key of ["before_script", "script", "after_script"])
      if (lines(job[key] || []).some((line) => PIPE_TO_SHELL.test(line))) problems.push(`${rel}: job '${name}' pipes a download into a shell`)
  }
  return problems
}

function environmentOf(job: Record<string, unknown>) {
  const environment = job.environment
  if (isMapping(environment)) return environment.name ? String(environment.name) : ""
  return environment ? pyStr(environment) : ""
}

/** A person starts the job: `when: manual` on the job, or on every rule that lets it run. */
function manual(job: Record<string, unknown>) {
  const rules = job.rules
  if (Array.isArray(rules) && rules.length > 0) {
    const runs = rules.filter((rule) => isMapping(rule) && rule.when !== "never") as Record<string, unknown>[]
    return runs.length > 0 && runs.every((rule) => rule.when === "manual")
  }
  return job.when === "manual"
}

function secrets(rel: string, where: string, variables: unknown) {
  if (!isMapping(variables)) return []
  return Object.entries(variables).flatMap(([key, value]) => {
    const literal = isMapping(value) ? value.value : value
    return SECRET_KEY.test(key) && typeof literal === "string" && literal && !literal.startsWith("$")
      ? [`${rel}: ${where}: '${key}' holds a value; secrets come from masked CI/CD variables, not the file`]
      : []
  })
}

/** Errors GitLab's CI lint reports for the file ([] = valid); undefined when the server cannot be asked. */
export async function remoteLint(ci: Record<string, unknown>, file: string, timeoutSeconds = 30) {
  const token = process.env[String(ci.token_var || "GITLAB_TOKEN")] ?? ""
  const api = String(ci.api || "").replace(/\/+$/, "")
  const project = String(ci.project || "")
  if (!api || !project || !token) return undefined
  const response = await fetch(`${api}/projects/${encodeURIComponent(project)}/ci/lint`, {
    method: "POST",
    headers: { "PRIVATE-TOKEN": token, "Content-Type": "application/json" },
    body: JSON.stringify({ content: readText(file) }),
    signal: AbortSignal.timeout(timeoutSeconds * 1000),
  }).catch(() => undefined)
  if (!response?.ok) return undefined
  const data = (await response.json().catch(() => undefined)) as Record<string, unknown> | undefined
  if (!data) return undefined
  if (data.valid) return []
  return Array.isArray(data.errors) && data.errors.length > 0 ? data.errors.map(String) : ["the configuration is not valid"]
}

export async function gate(context: GateContext) {
  const cfg = settings(context.cfg, "gitlab_ci")
  const files = "files" in cfg ? strings(cfg.files) : [".gitlab-ci.yml", "ci/**/*.yml", "ci/**/*.yaml"]
  const main = String(cfg.main ?? ".gitlab-ci.yml")
  const problems: string[] = []
  let count = 0
  for (const rel of context.changed) {
    const file = path.join(context.root, rel)
    if (!matches(rel, files) || !isFile(file)) continue
    count++
    const data = readYaml(file)
    if (data instanceof Error) {
      problems.push(`${rel}: not valid YAML (${data.message.split("\n")[0]})`)
      continue
    }
    problems.push(...checkFile(data, rel, cfg, rel === main))
  }
  if (count === 0) problems.push("no pipeline file was changed")
  const mainFile = path.join(context.root, main)
  if (problems.length === 0 && cfg.remote_lint && isFile(mainFile)) {
    const verdict = await remoteLint(isMapping(context.cfg.ci) ? context.cfg.ci : {}, mainFile)
    if (verdict === undefined)
      return new GateResult("cipipeline", false, "GitLab's CI lint could not be reached or is not configured (ci.api, ci.project, the token)", "", failures.ENV)
    problems.push(...verdict.map((error) => `${main}: GitLab CI lint: ${error}`))
  }
  return new GateResult(
    "cipipeline",
    problems.length === 0,
    problems.length === 0 ? `${count} pipeline file(s) ok` : "the pipeline is not sound",
    problems.slice(0, 40).join("\n"),
  )
}

/** The pipeline file as gen-harness's loader reads it (YAML 1.1, GitLab's tags kept as plain values), or the error. */
function readYaml(file: string): unknown {
  try {
    return parseYaml11(readText(file))
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

function truthy(value: unknown) {
  if (Array.isArray(value)) return value.length > 0
  if (isMapping(value)) return Object.keys(value).length > 0
  return Boolean(value)
}

function pyStr(value: unknown): string {
  if (value === true) return "True"
  if (value === false) return "False"
  if (value === null || value === undefined) return "None"
  return String(value)
}

export const GATES = { cipipeline: gate }
