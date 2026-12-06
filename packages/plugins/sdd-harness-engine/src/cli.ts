#!/usr/bin/env bun
// Command line: sdd-harness [--project DIR] [--config FILE] <command>
//
//   sdd-harness version                   the engine's version and commit
//   sdd-harness profiles                  the installed stacks
//   sdd-harness config [--json]           the effective configuration of the project
//   sdd-harness init --profile P --name N [--package PKG] [--model M] [--force]   scaffold a new project
//   sdd-harness adopt TARGET --profile P --name N [--package PKG] [--model M] [--init-git] [--allow-dirty]
//                                         bring the harness to an existing project: scaffold, assess, file the roadmap
//   sdd-harness assess                    measure the project against the rules again (00_adoption/output/ASSESSMENT.md)
//   sdd-harness validate                  everything that can be checked before a run
//   sdd-harness preflight                 the environment: git, the model CLI, the project's own checks
//   sdd-harness plan | status [--cost | --json]   the backlog in run order; where the run stands
//   sdd-harness prompt ID [--mode MODE]   the contract a task's attempt gets
//   sdd-harness identity [--write]        the standing instructions rendered from the rules (AGENTS.md)
//   sdd-harness unblock ID                a blocked task goes back to PENDING
//   sdd-harness rules [status | approve --by NAME]   rules change only with a person's approval
//   sdd-harness documents                 the requirement, specification and decision documents, approved or draft
//   sdd-harness approve [FILE ...] --by NAME   a person approves them (every draft one when none is named)
//   sdd-harness signoff [PHASE --by NAME]  a person's review of a finished phase (review.phase_signoff)
//   sdd-harness stage NAME [--model M] [--dry-run]    one planning stage: requirements, specs or backlog
//   sdd-harness stages [--first NAME] [--model M] [--dry-run]   the planning stages in order, stopping at the first
//                                         that is not accepted
//   sdd-harness run [--forever] [--once] [--task ID] [--max-tasks N] [--dry-run] [--skip-preflight]
//   sdd-harness ui [--host H] [--port 8787] [--no-open] [--read-only] [--allow-remote-actions] [--host-name NAME ...]
//                  [--tls-cert FILE --tls-key FILE] [--dry-run]   the project's dashboard in a browser
//   sdd-harness users list | add NAME [--role approver] [--password-stdin] | remove NAME   the dashboard's accounts
//
// Exit codes: 0 done, 1 a problem, 2 nothing runnable or bad input, 3 not ready, 4 run budget reached, 5 another run
// holds the project, 6 the rules changed and wait for a person's approval.

import path from "node:path"
import { adopt, summary, writeAssessment } from "./adopt.js"
import { BacklogError } from "./backlog.js"
import { documentsCommand, identity, plan, preflight, rulesCommand, showPrompt, signoff, status, statusJson, unblock, validate } from "./commands.js"
import { ConfigError, listProfiles, loadConfig } from "./config.js"
import { describe } from "./governance.js"
import { Orchestrator, Stop } from "./orchestrator.js"
import { configuredModel, initProject } from "./scaffold.js"
import { NAMES } from "./stages.js"
import { stopOnSignal } from "./children.js"
import { CiHalt } from "./steps.js"
import { engineId } from "./version.js"

// The installed `sdd-harness` runs this file with OpenCode's own Bun (`BUN_BE_BUN=1 opencode cli.ts`). The engine
// starts `opencode run` for each attempt, which must be OpenCode again, not Bun.
delete process.env.BUN_BE_BUN

const USAGE =
  "usage: sdd-harness [--project DIR] [--config FILE] version | profiles | config [--json] | init --profile P --name N | " +
  "adopt TARGET --profile P --name N | assess | validate | preflight | plan | " +
  "status [--cost | --json] | prompt ID [--mode MODE] | identity [--write] | unblock ID | rules [status | approve --by NAME] | " +
  "documents | approve [FILE ...] --by NAME | " +
  "stage NAME [--model M] [--dry-run] | stages [--first NAME] [--model M] [--dry-run] | " +
  "signoff [PHASE --by NAME] | run [--forever] [--once] [--task ID] [--max-tasks N] [--dry-run] [--skip-preflight] | " +
  "ui [--host H] [--port P] [--no-open] [--read-only] [--allow-remote-actions] [--host-name NAME] [--tls-cert F --tls-key F] | " +
  "users list | add NAME [--role approver] [--password-stdin] | remove NAME"

const args = parseArgs(process.argv.slice(2))
// A run or a planning stage that is stopped ends the gates and model attempts it started (children.ts).
if (args.command === "run" || args.command === "stage" || args.command === "stages") stopOnSignal()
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
  if (args.command === "init") {
    const written = await initProject(args.project, args.value("--profile") ?? "", args.value("--name") ?? "", args.value("--package") ?? "", args.flag("--force"), args.value("--model") ?? configuredModel(args.project))
    print(`written: ${written.length > 0 ? written.join(", ") : "nothing (files exist; use --force)"}`)
    return print("next: edit .harness/project.yaml and _reference/rules.md, write the backlog (or `sdd-harness stage backlog`), then `sdd-harness validate`")
  }
  if (args.command === "adopt") {
    // The port copies no engine into a project (sdd-harness/differences.md, HX-11), so there is none to upgrade.
    if (args.flag("--upgrade")) throw new ConfigError("sdd-harness copies no engine into a project, so there is none to upgrade; a new engine is a rule change the next run asks a person to approve")
    const profile = args.value("--profile") ?? ""
    const name = args.value("--name") ?? ""
    if (!profile || !name) throw new ConfigError("adopt needs --profile and --name")
    const result = await adopt(required(args.positional[0], "the folder of the project"), {
      profile,
      name,
      pkg: args.value("--package") ?? "",
      initGit: args.flag("--init-git"),
      allowDirty: args.flag("--allow-dirty"),
      model: args.value("--model") ?? configuredModel(path.resolve(required(args.positional[0], "the folder of the project"))),
    })
    print(`adopted ${result.target} (commit ${result.commit})`)
    print(summary(result))
    return print(
      `next: read ${result.target}/00_adoption/output/ASSESSMENT.md, submit what the application does as business requirements, ` +
        "then `sdd-harness stages` and `sdd-harness run`",
    )
  }
  const known = ["assess", "config", "validate", "preflight", "plan", "status", "prompt", "identity", "unblock", "rules", "documents", "approve", "signoff", "stage", "stages", "run", "ui", "users"]
  if (!args.command || !known.includes(args.command)) {
    console.error(USAGE)
    return 2
  }
  const cfg = await loadConfig(args.project, { configFile: args.config })
  if (args.command === "config") {
    const visible = Object.fromEntries(Object.entries(cfg).filter(([key]) => !key.startsWith("_")))
    return print(args.flag("--json") ? JSON.stringify(visible, null, 2) : Bun.YAML.stringify(visible, null, 2))
  }
  if (args.command === "assess") {
    const result = await writeAssessment(args.project, cfg, false)
    print(summary(result))
    return print(`written: ${result.written[0]}`)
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
  if (args.command === "documents") return documentsCommand(args.project, cfg, "list", [], "")
  if (args.command === "approve") return documentsCommand(args.project, cfg, "approve", args.positional, args.value("--by") ?? "")
  if (args.command === "users") {
    const { usersCommand } = await import("./dashboard/users.js")
    return usersCommand(args.project, cfg, args.positional[0] ?? "", args.positional.slice(1).join(" "), args.value("--role") ?? "submitter", args.flag("--password-stdin"))
  }
  if (args.command === "ui") {
    const { serve } = await import("./dashboard/server.js")
    const port = Number(args.value("--port") ?? "8787")
    if (!Number.isInteger(port) || port < 0) throw new ConfigError(`--port needs a number, got '${args.value("--port")}'`)
    return serve(args.project, {
      host: args.value("--host") ?? "127.0.0.1",
      port,
      configFile: args.config,
      open: !args.flag("--no-open"),
      readOnly: args.flag("--read-only"),
      allowRemoteActions: args.flag("--allow-remote-actions"),
      dryRun: args.flag("--dry-run"),
      tlsCert: args.value("--tls-cert") ?? "",
      tlsKey: args.value("--tls-key") ?? "",
      names: args.values("--host-name"),
    })
  }

  const dryRun = args.flag("--dry-run")
  const orch = await Orchestrator.create(args.project, cfg, dryRun)
  // At a terminal the question is asked; elsewhere the run stops.
  if (process.stdin.isTTY && process.stdout.isTTY) orch.askApproval = askOnTerminal
  if (args.command === "plan") return plan(orch)
  if (args.command === "status") return args.flag("--json") ? statusJson(orch) : status(orch, args.flag("--cost"))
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
  const valued = new Set([
    "--project", "--config", "--by", "--task", "--max-tasks", "--mode", "--model", "--first", "--profile", "--name", "--package",
    "--host", "--port", "--host-name", "--tls-cert", "--tls-key", "--role",
  ])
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
    /** Every value of a flag that may be given more than once. */
    values: (flag: string) => argv.flatMap((item, index) => (item === flag && argv[index + 1] !== undefined ? [argv[index + 1] ?? ""] : [])),
    flag: (name: string) => argv.includes(name),
  }
}
