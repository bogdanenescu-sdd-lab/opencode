#!/usr/bin/env bun
// Command line: sdd-harness [--project DIR] [--config FILE] <command>
//
//   sdd-harness version              the engine's version and commit
//   sdd-harness profiles             the installed stacks
//   sdd-harness config [--json]      the effective configuration of the project

import path from "node:path"
import { ConfigError, listProfiles, loadConfig } from "./config.js"
import { engineId } from "./version.js"

const USAGE = "usage: sdd-harness [--project DIR] [--config FILE] version | profiles | config [--json]"

const args = parseArgs(process.argv.slice(2))
process.exit(await main())

async function main() {
  if (args.command === "version") return print(`sdd-harness ${engineId()}`)
  if (args.command === "profiles") return print(listProfiles().join("\n"))
  if (args.command === "config") return printConfig()
  console.error(USAGE)
  return 2
}

async function printConfig() {
  // A configuration error is the expected outcome for a broken project: report it, don't crash.
  const loaded = await loadConfig(args.project, { configFile: args.config }).catch((error: unknown) => {
    if (error instanceof ConfigError) return error
    throw error
  })
  if (loaded instanceof ConfigError) {
    console.error(loaded.message)
    return 1
  }
  const visible = Object.fromEntries(Object.entries(loaded).filter(([key]) => !key.startsWith("_")))
  return print(args.json ? JSON.stringify(visible, null, 2) : Bun.YAML.stringify(visible, null, 2))
}

function print(text: string) {
  console.log(text)
  return 0
}

function parseArgs(argv: string[]) {
  const value = (flag: string) => {
    const index = argv.indexOf(flag)
    return index >= 0 ? argv[index + 1] : undefined
  }
  const flags = new Set(["--project", "--config"])
  const command = argv.find((item, index) => !item.startsWith("--") && !flags.has(argv[index - 1] ?? ""))
  return {
    command,
    project: path.resolve(value("--project") ?? "."),
    config: value("--config"),
    json: argv.includes("--json"),
  }
}
