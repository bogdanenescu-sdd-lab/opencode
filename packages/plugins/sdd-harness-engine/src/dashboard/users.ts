// `sdd-harness users list | add NAME [--role approver] [--password-stdin] | remove NAME`: the accounts of the dashboard
// (auth.ts). Ported from gen-harness usercmd.py (HX-15).

import path from "node:path"
import { State } from "../state.js"
import { add, AuthError, load, remove, usersPath } from "./auth.js"

export async function usersCommand(root: string, cfg: Record<string, unknown>, action: string, name: string, role: string, fromStdin: boolean) {
  const file = usersPath(root, cfg)
  if (action === "list") {
    const users = load(file)
    const lines = Object.keys(users)
      .sort()
      .map((user) => `${user.padEnd(30)} ${users[user]?.role ?? ""}`)
    console.log(lines.join("\n") || "no accounts: the dashboard asks for no login and records names as typed")
    return 0
  }
  if (action !== "add" && action !== "remove") {
    console.error("users needs list, add NAME or remove NAME")
    return 2
  }
  if (!name) {
    console.error("name the account")
    return 2
  }
  if (action === "remove") {
    if (!remove(file, name)) {
      console.error(`no account '${name}'`)
      return 2
    }
    record(root, cfg, "removed", name)
    console.log(`removed ${name}`)
    return 0
  }
  const password = fromStdin ? ((await firstLine()) ?? "") : await askTwice(name)
  if (password === undefined) {
    console.error("the two passwords differ")
    return 2
  }
  try {
    add(file, name, password, role || "submitter")
  } catch (error) {
    if (!(error instanceof AuthError)) throw error
    console.error(`error: ${error.message}`)
    return 2
  }
  record(root, cfg, "saved", name, role || "submitter")
  console.log(`account ${name} (${role || "submitter"}) saved; the dashboard now asks for a login`)
  return 0
}

/** Accounts change only through this command; the ledger entry is what tells a running attempt it was a person. */
function record(root: string, cfg: Record<string, unknown>, change: string, account: string, role = "") {
  new State(path.join(root, String(cfg.state_dir))).log("accounts_changed", null, { change, account, role })
}

/** The password typed twice at the terminal, without echo; undefined when the two differ. */
async function askTwice(name: string) {
  const prompts = [`password for ${name}: `, "again: "]
  const answers: string[] = []
  const typed: string[] = []
  const tty = process.stdin.isTTY
  if (tty) process.stdin.setRawMode(true)
  process.stdout.write(prompts[0] ?? "")
  try {
    for await (const chunk of process.stdin) {
      for (const char of String(chunk)) {
        if (char === "\u0003") process.exit(130)
        if (char === "\r" || char === "\n") {
          answers.push(typed.splice(0).join(""))
          process.stdout.write("\n")
          if (answers.length === prompts.length) return answers[0] === answers[1] ? answers[0] : undefined
          process.stdout.write(prompts[answers.length] ?? "")
        } else if (char === "\u007f") typed.pop()
        else typed.push(char)
      }
    }
    return undefined
  } finally {
    if (tty) process.stdin.setRawMode(false)
  }
}

async function firstLine() {
  for await (const line of console) return line
  return undefined
}
