// Loads the realms kept as code (deploy/keycloak/*.json) into the Keycloak at KEYCLOAK_URL through its admin API, so
// tests run against exactly the clients and roles in the repository. Installed by `sdd-harness init` from the
// web-base stack and locked afterwards; the stack's `suite` and `full` commands and the pipeline run it first.
//
//   node ci/scripts/keycloak-import.mjs [folder]      default folder: deploy/keycloak
//
// A realm file replaces the realm of the same name. A `dev-*.json` file whose realm was loaded by another file of this
// run is added to it (partial import: development users, say); otherwise it is a realm of its own. `${NAME}` in a file
// (upper case, as in client secrets) is replaced by the environment variable NAME; a missing one is an error. Needs
// KEYCLOAK_ADMIN_USER and KEYCLOAK_ADMIN_PASSWORD, an administrator of the master realm.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"

const folder = process.argv[2] ?? path.join("deploy", "keycloak")
const files = existsSync(folder)
  ? readdirSync(folder)
      .filter((name) => name.endsWith(".json"))
      .sort((a, b) => Number(a.startsWith("dev-")) - Number(b.startsWith("dev-")) || a.localeCompare(b))
  : []
if (files.length === 0) {
  console.log(`keycloak-import: no realm files in ${folder}`)
  process.exit(0)
}

const base = new URL(`${(process.env.KEYCLOAK_URL || "http://localhost:8080").replace(/\/+$/, "")}/`)
const user = process.env.KEYCLOAK_ADMIN_USER
const password = process.env.KEYCLOAK_ADMIN_PASSWORD
if (!user || !password) fail("set KEYCLOAK_ADMIN_USER and KEYCLOAK_ADMIN_PASSWORD (an administrator of the master realm)")

const login = await call("realms/master/protocol/openid-connect/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: user, password }),
})
if (!login.ok) fail(`the administrator login was refused (${login.status})`)
const token = (await login.json()).access_token
const admin = (resource, init = {}) =>
  call(`admin/realms${resource}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers } })

const loaded = new Set()
for (const name of files) {
  const text = fill(readFileSync(path.join(folder, name), "utf8"), name)
  const realm = JSON.parse(text).realm
  if (typeof realm !== "string" || !realm) fail(`${name}: no "realm" name`)
  if (name.startsWith("dev-") && loaded.has(realm)) {
    const added = await admin(`/${encodeURIComponent(realm)}/partialImport`, {
      method: "POST",
      body: JSON.stringify({ ...JSON.parse(text), ifResourceExists: "OVERWRITE" }),
    })
    if (!added.ok) fail(`${name}: adding to realm ${realm} failed (${added.status}): ${await added.text()}`)
    console.log(`keycloak-import: ${name} added to realm ${realm}`)
    continue
  }
  const removed = await admin(`/${encodeURIComponent(realm)}`, { method: "DELETE" })
  if (!removed.ok && removed.status !== 404) fail(`${name}: removing the old realm ${realm} failed (${removed.status})`)
  const created = await admin("", { method: "POST", body: text })
  if (!created.ok) fail(`${name}: creating realm ${realm} failed (${created.status}): ${await created.text()}`)
  loaded.add(realm)
  console.log(`keycloak-import: ${name} loaded as realm ${realm}`)
}

/** `${NAME}` -> the environment variable NAME. Keycloak's own `${role_...}` texts are lower case and stay. */
function fill(text, name) {
  const missing = [...text.matchAll(/\$\{([A-Z][A-Z0-9_]*)\}/g)].map((match) => match[1]).filter((key) => process.env[key] === undefined)
  if (missing.length > 0) fail(`${name}: set ${[...new Set(missing)].join(", ")}`)
  // JSON.stringify(...).slice(1, -1): the value as it must be written inside a JSON string.
  return text.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (_, key) => JSON.stringify(process.env[key]).slice(1, -1))
}

async function call(resource, init) {
  return fetch(new URL(resource, base), init).catch((error) => fail(`Keycloak at ${base} cannot be reached (${error.cause?.code ?? error.message})`))
}

function fail(message) {
  console.error(`keycloak-import: ${message}`)
  process.exit(1)
}
