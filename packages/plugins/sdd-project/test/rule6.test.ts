import { describe, expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import plugin from "../index.js"
import { parse } from "../src/features/commands/parse.js"
import { toolArgs } from "../src/features/tools/register.js"
import { COMMANDS, type CommandName, PERSON_ONLY, READ_ONLY, TOOLS, type ToolName } from "../src/shared/catalog.js"
import { load, recordingContext } from "./support.js"

// sdd-harness/BACKLOG.md, rule 6: approving documents or rules, signing off phases, managing users, starting and
// stopping a build, and unblocking tasks are commands for people. None of them is ever a model tool.

describe("rule 6: the model's tools only read", () => {
  test("the plugin registers exactly the read-only tools, and each runs a read-only subcommand", async () => {
    const recorded = recordingContext(mkdtempSync(path.join(tmpdir(), "sdd-project-")))
    await load(plugin, recorded.context)
    expect([...recorded.tools.keys()].sort()).toEqual(Object.keys(TOOLS).sort())
    for (const name of recorded.tools.keys()) {
      const [subcommand] = toolArgs(name as ToolName, { task: "ABC-01" })
      expect([name, (READ_ONLY as readonly string[]).includes(subcommand ?? "")]).toEqual([name, true])
      expect([name, (PERSON_ONLY as readonly string[]).includes(subcommand ?? "")]).toEqual([name, false])
    }
  })

  test("every person's action is a command", async () => {
    const recorded = recordingContext(mkdtempSync(path.join(tmpdir(), "sdd-project-")))
    await load(plugin, recorded.context)
    expect([...recorded.commands.keys()].sort()).toEqual(Object.keys(COMMANDS).sort())
    // What each person's action runs, reached through the commands.
    const runs = (name: CommandName, text: string) => {
      const parsed = parse(name, text)
      return parsed.kind === "run" || parsed.kind === "start" ? parsed.args.slice(0, 2).join(" ") : parsed.kind
    }
    expect({
      init: runs("project-init", "generic Demo"),
      adopt: runs("project-adopt", "generic Demo"),
      plan: runs("project-plan", ""),
      stage: runs("project-plan", "specs"),
      build: runs("project-run", ""),
      stop: runs("project-stop", ""),
      unblock: runs("project-unblock", "ABC-01"),
      approveDocuments: runs("project-approve", "02_specs/output/a.md --by Ana Pop"),
      approveRules: runs("project-approve", "rules --by Ana Pop"),
      signoff: runs("project-signoff", "1 --by Ana Pop"),
    }).toEqual({
      init: "init --profile",
      adopt: "adopt .",
      plan: "stages",
      stage: "stage specs",
      build: "run",
      stop: "stop",
      unblock: "unblock ABC-01",
      approveDocuments: "approve 02_specs/output/a.md",
      approveRules: "rules approve",
      signoff: "signoff 1",
    })
  })

  test("the format skills are added", async () => {
    const recorded = recordingContext(mkdtempSync(path.join(tmpdir(), "sdd-project-")))
    await load(plugin, recorded.context)
    expect([...recorded.skills.keys()].sort()).toEqual(["project-backlog", "project-spec", "project-submission"])
    for (const skill of recorded.skills.values()) expect([skill.id, skill.name, Boolean(skill.description), skill.content.startsWith("#")]).toEqual([skill.id, skill.id, true, true])
  })
})
