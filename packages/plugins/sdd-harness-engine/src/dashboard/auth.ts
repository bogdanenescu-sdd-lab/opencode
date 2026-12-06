// Logins for the dashboard: who submits and who approves is verified, not typed. Ported from gen-harness uiauth.py
// (HX-15); an accounts file gen-harness wrote keeps working.
//
// Accounts live in `<state_dir>/users.json` (outside git, out of reach of every task): a name, a role and a salted
// PBKDF2-SHA256 hash of the password. `sdd-harness users add NAME --role approver|submitter` creates one.
//
//   submitter   may read, submit requirements and withdraw their own
//   approver    may also withdraw anyone's, edit and approve documents, approve rules, sign off phases and start or
//               stop the planning and the build
//
// As soon as one account exists the dashboard asks for a login before it shows anything, the name recorded with an
// action is the logged-in one, and an approval needs an approver. Without accounts the dashboard works as before
// (names are typed). A login is a random cookie kept in memory by the server; it ends with the server or after `TTL`
// seconds without use. Five wrong passwords lock a name for a minute.

import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto"
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs"
import path from "node:path"
import { isMapping } from "../yaml.js"

export const ROLES = ["submitter", "approver"]
const APPROVER_ONLY = ["/api/approve", "/api/rules/approve", "/api/plan/start", "/api/plan/stop", "/api/build/start", "/api/build/stop", "/api/signoff", "/api/document"]
/** The PBKDF2 rounds of a new password; each account keeps the count it was made with. */
export const hashing = { rounds: 240_000 }
export const TTL = 12 * 3600
export const MAX_FAILS = 5
export const LOCK_SECONDS = 60
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._@-]{1,78}$/
export const COOKIE = "harness_login"

export class AuthError extends Error {}

export interface User {
  readonly name: string
  readonly role: string
}

interface Account {
  role: string
  salt: string
  rounds: number
  hash: string
}

export function usersPath(root: string, cfg: Record<string, unknown>) {
  return path.join(root, String(cfg.state_dir), "users.json")
}

export function load(file: string): Record<string, Account> {
  try {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"))
    return isMapping(data) ? (data as Record<string, Account>) : {}
  } catch {
    return {}
  }
}

export function add(file: string, rawName: string, password: string, role = "submitter") {
  const name = rawName.split(/\s+/).filter(Boolean).join(" ")
  if (!NAME.test(name)) throw new AuthError("a name is 2 to 79 letters, digits, spaces or . _ @ -")
  if (!ROLES.includes(role)) throw new AuthError(`a role is one of ${ROLES.join(", ")}`)
  if (Array.from(password).length < 10) throw new AuthError("a password has at least 10 characters")
  const users = load(file)
  const salt = randomBytes(16)
  users[name] = { role, salt: salt.toString("hex"), rounds: hashing.rounds, hash: hash(password, salt, hashing.rounds) }
  save(file, users)
}

export function remove(file: string, name: string) {
  const users = load(file)
  if (!(name in users)) return false
  delete users[name]
  save(file, users)
  return true
}

/** The user when the password is right. Takes the same time for an unknown name. */
export function verify(file: string, name: string, password: string): User | undefined {
  const account = load(file)[name]
  const salt = account ? Buffer.from(account.salt, "hex") : Buffer.alloc(16)
  const got = Buffer.from(hash(password, salt, account ? Number(account.rounds) : hashing.rounds), "hex")
  const want = Buffer.from(account?.hash ?? "", "hex")
  return account && got.length === want.length && timingSafeEqual(got, want) ? { name, role: account.role } : undefined
}

/** The logins of one running server. */
export class Logins {
  private readonly sessions = new Map<string, User & { seen: number }>()
  private readonly fails = new Map<string, number[]>()

  constructor(
    readonly file: string,
    private readonly now: () => number = () => Date.now() / 1000,
  ) {}

  required() {
    return Object.keys(load(this.file)).length > 0
  }

  /** A new cookie value; throws AuthError when refused. */
  login(rawName: string, password: string) {
    const name = String(rawName).split(/\s+/).filter(Boolean).join(" ")
    const recent = (this.fails.get(name) ?? []).filter((at) => this.now() - at < LOCK_SECONDS)
    if (recent.length >= MAX_FAILS) throw new AuthError("too many wrong passwords; wait a minute")
    const user = verify(this.file, name, String(password))
    if (user === undefined) {
      this.fails.set(name, [...recent, this.now()])
      throw new AuthError("wrong name or password")
    }
    this.fails.delete(name)
    const cookie = randomBytes(32).toString("base64url")
    this.sessions.set(cookie, { ...user, seen: this.now() })
    return cookie
  }

  user(cookie: string): User | undefined {
    const session = this.sessions.get(cookie)
    if (session === undefined) return undefined
    const current = load(this.file)[session.name]
    // Expired, or the account was removed meanwhile.
    if (this.now() - session.seen > TTL || current === undefined) {
      this.sessions.delete(cookie)
      return undefined
    }
    session.seen = this.now()
    return { name: session.name, role: current.role }
  }

  logout(cookie: string) {
    this.sessions.delete(cookie)
  }
}

export function cookieOf(header: string) {
  return (
    header
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.split("=")[0] === COOKIE)
      ?.slice(COOKIE.length + 1) ?? ""
  )
}

/** Why this user may not call this action ("" = they may). `owner` = who submitted the thing a withdrawal names. */
export function may(user: User | undefined, route: string, owner?: string) {
  if (user === undefined) return "log in first"
  if (user.role === "approver") return ""
  if (APPROVER_ONLY.includes(route)) return "this needs an approver; your account is a submitter"
  if (route === "/api/requirements/withdraw" && owner !== user.name) return "a submitter withdraws only their own requirements; ask an approver"
  return ""
}

/** Python's hashlib.pbkdf2_hmac("sha256", ...) with its default 32-byte key, as hex. */
function hash(password: string, salt: Buffer, rounds: number) {
  return pbkdf2Sync(Buffer.from(password, "utf8"), salt, rounds, 32, "sha256").toString("hex")
}

/** Written private (0600) and swapped in whole, so a reader never sees half a file. */
function save(file: string, users: Record<string, Account>) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  const fd = openSync(temporary, "w", 0o600)
  try {
    writeSync(fd, sortedJson(users))
  } finally {
    closeSync(fd)
  }
  renameSync(temporary, file)
}

/** json.dump(users, indent=2, sort_keys=True), as gen-harness writes the file. */
function sortedJson(value: unknown, at = ""): string {
  if (!isMapping(value)) return JSON.stringify(value)
  const keys = Object.keys(value).sort()
  if (keys.length === 0) return "{}"
  const inner = `${at}  `
  return `{\n${keys.map((key) => `${inner}${JSON.stringify(key)}: ${sortedJson(value[key], inner)}`).join(",\n")}\n${at}}`
}
