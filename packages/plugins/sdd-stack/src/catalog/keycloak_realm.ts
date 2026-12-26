// Gate `realm`: a changed identity-provider realm file (Keycloak realm export, kept as code) is safe to import: valid
// JSON, TLS required, brute-force protection on, self-registration off unless allowed, no client accepts every
// redirect or origin, no implicit flow, public clients do not use the password grant, no secret written in the file,
// no user with credentials outside a development realm. Ported from gen-harness catalog/keycloak_realm.py.
//
// catalog.realm: {files: ["deploy/keycloak/*.json"], dev_files: ["deploy/keycloak/dev-*.json"], allow_registration: false}

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { matches } from "../glob.js"
import { isMapping } from "../yaml.js"
import { isFile, readText, settings, strings } from "./common.js"

const PLACEHOLDER = /^(\$\{[^}]+\}|\*+)?$/
const SECRET_KEY = /(secret|password|privateKey|clientSecret)$/i

function secrets(node: unknown, where: string, out: string[]) {
  if (isMapping(node)) {
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === "string" && SECRET_KEY.test(key) && !PLACEHOLDER.test(value)) out.push(`${where}.${key}: a secret is written in the file; use a \${placeholder}`)
      else secrets(value, `${where}.${key}`, out)
    }
  } else if (Array.isArray(node)) node.forEach((item, index) => secrets(item, `${where}[${index}]`, out))
}

export function checkRealm(realm: Record<string, unknown>, rel: string, dev: boolean, cfg: Record<string, unknown>) {
  const problems: string[] = []
  const name = "realm" in realm ? pyStr(realm.realm) : "?"
  const ssl = "sslRequired" in realm ? realm.sslRequired : "external"
  if (ssl !== "external" && ssl !== "all") problems.push(`${rel}: realm ${name}: sslRequired must be external or all`)
  if (realm.bruteForceProtected !== true) problems.push(`${rel}: realm ${name}: bruteForceProtected must be true`)
  if (truthy(realm.registrationAllowed) && !truthy(cfg.allow_registration)) problems.push(`${rel}: realm ${name}: self-registration is on`)
  for (const client of list(realm.clients).filter(isMapping)) {
    const id = "clientId" in client ? pyStr(client.clientId) : "?"
    for (const field of ["redirectUris", "webOrigins"])
      for (const uri of list(client[field]).map(String))
        if (uri === "*" || uri === "/*" || /^https?:\/\/\*/.test(uri) || (uri.startsWith("http://") && !dev && !uri.includes("localhost")))
          problems.push(`${rel}: client ${id}: ${field} '${uri}' is too wide or not TLS`)
    if (truthy(client.implicitFlowEnabled)) problems.push(`${rel}: client ${id}: the implicit flow is enabled`)
    if (truthy(client.publicClient) && truthy(client.directAccessGrantsEnabled) && !dev) problems.push(`${rel}: client ${id}: a public client must not use the password grant`)
  }
  if (!dev) {
    for (const user of list(realm.users).filter(isMapping))
      if (truthy(user.credentials)) problems.push(`${rel}: user ${"username" in user ? pyStr(user.username) : "?"} is shipped with credentials`)
    const found: string[] = []
    secrets(realm, name, found)
    problems.push(...found.map((problem) => `${rel}: ${problem}`))
  }
  return problems
}

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "realm")
  const files = "files" in cfg ? strings(cfg.files) : ["deploy/keycloak/*.json"]
  const devFiles = strings(cfg.dev_files)
  const problems: string[] = []
  let count = 0
  for (const rel of context.changed) {
    const file = path.join(context.root, rel)
    if (!matches(rel, files) || !isFile(file)) continue
    count++
    const data = readJson(file)
    if (typeof data === "string") {
      problems.push(`${rel}: not valid JSON (${data})`)
      continue
    }
    for (const realm of Array.isArray(data) ? data : [data]) if (isMapping(realm)) problems.push(...checkRealm(realm, rel, matches(rel, devFiles), cfg))
  }
  return new GateResult(
    "realm",
    problems.length === 0,
    problems.length === 0 ? `${count} realm file(s) ok` : "realm configuration is not safe",
    problems.slice(0, 40).join("\n"),
  )
}

/** The file as JSON, or the parser's message (its wording is the engine's, see differences.md). */
function readJson(file: string): unknown {
  try {
    return JSON.parse(readText(file))
  } catch (error) {
    if (error instanceof SyntaxError) return error.message
    throw error
  }
}

/** Python's truthiness of a JSON value. */
function truthy(value: unknown) {
  if (Array.isArray(value)) return value.length > 0
  if (isMapping(value)) return Object.keys(value).length > 0
  return Boolean(value)
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function pyStr(value: unknown): string {
  if (value === true) return "True"
  if (value === false) return "False"
  if (value === null || value === undefined) return "None"
  return String(value)
}

export const GATES = { realm: gate }
