#!/usr/bin/env bun
// Command line: sdd-harness [--project DIR] [--config FILE] <command>
//
//   sdd-harness version                   the engine's version and commit
//   sdd-harness profiles                  the installed stacks
//   sdd-harness config [--json]           the effective configuration of the project
//   sdd-harness validate                  everything that can be checked before a run
//   sdd-harness preflight                 the environment: git, the model CLI, the project's own checks
//   sdd-harness plan | status [--cost]    the backlog in run order; where the run stands
//   sdd-harness prompt ID [--mode MODE]   the contract a task's attempt gets
//   sdd-harness identity [--write]        the standing instructions rendered from the rules (AGENTS.md)
//   sdd-harness unblock ID                a blocked task goes back to PENDING
//   sdd-harness rules [status | approve --by NAME]   rules change only with a person's approval
//   sdd-harness signoff [PHASE --by NAME]  a person's review of a finished phase (review.phase_signoff)
//   sdd-harness stage NAME [--model M] [--dry-run]    one planning stage: requirements, specs or backlog
//   sdd-harness stages [--first NAME] [--model M] [--dry-run]   the planning stages in order, stopping at the first
//                                         that is not accepted
//   sdd-harness run [--forever] [--once] [--task ID] [--max-tasks N] [--dry-run] [--skip-preflight]
//
// Exit codes: 0 done, 1 a problem, 2 nothing runnable or bad input, 3 not ready, 4 run budget reached, 5 another run
// holds the project, 6 the rules changed and wait for a person's approval.

import path from "node:path"
import { BacklogError } from "./backlog.js"
import { identity, plan, preflight, rulesCommand, showPrompt, signoff, status, unblock, validate } from "./commands.js"
import { ConfigError, listProfiles, loadConfig } from "./config.js"
import { describe } from "./governance.js"
import { Orchestrator, Stop } from "./orchestrator.js"
import { NAMES } from "./stages.js"
import { CiHalt } from "./steps.js"
import { engineId } from "./version.js"

const USAGE =
  "usage: sdd-harness [--project DIR] [--config FILE] version | profiles | config [--json] | validate | preflight | plan | " +
  "status [--cost] | prompt ID [--mode MODE] | identity [--write] | unblock ID | rules [status | approve --by NAME] | " +
  "stage NAME [--model M] [--dry-run] | stages [--first NAME] [--model M] [--dry-run] | " +
  "signoff [PHASE --by NAME] | run [--forever] [--once] [--task ID] [--max-tasks N] [--dry-run] [--skip-preflight]"

const args = parseArgs(process.argv.slice(2))
process.exit(await main())

async function main() {
  // A broken project, backlog or pipeline is an expected outcome: report it, don't crash.
  try {
    return await dispatch()
  } catch (error) {
    if (error instanceof ConfigError || error instanceof BacklogError) {
      console.error(`error: ${error.message}`)
      return 2
    }
    if (error instanceof Stop || error instanceof CiHalt) {
      console.error(error.message)
      return 1
    }
    throw error
  }
}

async function dispatch() {
  if (args.command === "version") return print(`sdd-harness ${engineId()}`)
  if (args.command === "profiles") return print(listProfiles().join("\n"))
  const known = ["config", "validate", "preflight", "plan", "status", "prompt", "identity", "unblock", "rules", "signoff", "stage", "stages", "run"]
  if (!args.command || !known.includes(args.command)) {
    console.error(USAGE)
    return 2
  }
  const cfg = await loadConfig(args.project, { configFile: args.config })
  if (args.command === "config") {
    const visible = Object.fromEntries(Object.entries(cfg).filter(([key]) => !key.startsWith("_")))
    return print(args.flag("--json") ? JSON.stringify(visible, null, 2) : Bun.YAML.stringify(visible, null, 2))
  }
  if (args.command === "validate") return validate(args.project, cfg)
  if (args.command === "preflight") return preflight(cfg, args.project)
  if (args.command === "identity") return identity(args.project, cfg, args.flag("--write"))
  if (args.command === "unblock") return unblock(args.project, cfg, required(args.positional[0], "a task ID"))
  if (args.command === "signoff") {
    const phase = args.positional[0]
    if (phase !== undefined && !/^\d+$/.test(phase)) throw new ConfigError(`signoff needs a phase number, got '${phase}'`)
    return signoff(args.project, cfg, phase === undefined ? undefined : Number(phase), args.value("--by") ?? "")
  }
  if (args.command === "rules") return rulesCommand(args.project, cfg, args.positional[0] ?? "status", args.value("--by") ?? "")

  const dryRun = args.flag("--dry-run")
  const orch = await Orchestrator.create(args.project, cfg, dryRun)
  // At a terminal the question is asked; elsewhere the run stops.
  if (process.stdin.isTTY && process.stdout.isTTY) orch.askApproval = askOnTerminal
  if (args.command === "plan") return plan(orch)
  if (args.command === "status") return status(orch, args.flag("--cost"))
  if (args.command === "prompt") return showPrompt(orch, required(args.positional[0], "a task ID"), args.value("--mode") ?? "")
  if (args.command === "stage" || args.command === "stages") {
    if (!(await ready(orch, cfg, dryRun, false, true))) return 3
    const model = args.value("--model") ?? ""
    if (args.command === "stage") return orch.runStage(required(args.positional[0], "a stage name"), model)
    const first = args.value("--first") ?? NAMES[0]
    if (!(NAMES as readonly string[]).includes(first)) throw new ConfigError(`unknown stage '${first}' (known: ${NAMES.join(", ")})`)
    for (const name of NAMES.slice(NAMES.indexOf(first as (typeof NAMES)[number]))) {
      const code = await orch.runStage(name, model)
      if (code) return code
    }
    return 0
  }
  if (!(await ready(orch, cfg, dryRun, args.flag("--skip-preflight")))) return 3
  return orch.run(args.flag("--forever"), args.flag("--once"), args.value("--task"), Number(args.value("--max-tasks") ?? 0))
}

async function ready(orch: Orchestrator, cfg: Record<string, unknown>, dryRun: boolean, skipPreflight: boolean, planning = false) {
  // The planning stages may use another adapter.
  const adapter = planning ? orch.eng.planner()[0] : orch.eng.adapter
  if (!dryRun && !adapter.ensureReady()) return false
  if (!skipPreflight && !dryRun && (await preflight(cfg, args.project)) !== 0) {
    console.log("preflight failed; fix the environment or use --skip-preflight")
    return false
  }
  if (!orch.git.isRepo()) {
    console.log("the project must be a git repository")
    return false
  }
  return true
}

/** Asks the person at the terminal; the approver's name, or undefined when refused. */
function askOnTerminal(pending: Parameters<typeof describe>[0]) {
  console.log(`The rules of this project differ from what was approved:\n${describe(pending)}`)
  console.log("Review them (git diff, or the files above). Rules change only with a person's approval.")
  const name = prompt("Type your name to approve these rules, or press Enter to stop:")?.trim()
  return name || undefined
}

function required(value: string | undefined, what: string) {
  if (value) return value
  throw new ConfigError(`${args.command} needs ${what}`)
}

function print(text: string) {
  console.log(text)
  return 0
}

function parseArgs(argv: string[]) {
  const valued = new Set(["--project", "--config", "--by", "--task", "--max-tasks", "--mode", "--model", "--first"])
  const value = (flag: string) => {
    const index = argv.indexOf(flag)
    return index >= 0 ? argv[index + 1] : undefined
  }
  const words = argv.filter((item, index) => !item.startsWith("--") && !valued.has(argv[index - 1] ?? ""))
  return {
    command: words[0],
    positional: words.slice(1),
    project: path.resolve(value("--project") ?? "."),
    config: value("--config"),
    value,
    flag: (name: string) => argv.includes(name),
  }
}
