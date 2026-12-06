import { describe, expect, test } from "bun:test"
import { parse, words } from "../src/features/commands/parse.js"

describe("what a person types", () => {
  test("words split like a shell's, with quotes", () => {
    expect(words(`spring "Leave requests" --package 'com.acme.leave'`)).toEqual(["spring", "Leave requests", "--package", "com.acme.leave"])
  })

  test("a project's name may be several words, quoted or not", () => {
    const expected = { kind: "run" as const, args: ["init", "--profile", "spring", "--name", "Leave requests", "--package", "com.acme.leave"], analyst: true }
    expect(parse("project-init", "spring Leave requests --package com.acme.leave")).toEqual(expected)
    expect(parse("project-init", `spring "Leave requests" --package com.acme.leave`)).toEqual(expected)
    expect(parse("project-adopt", "generic Calc")).toEqual({ kind: "run", args: ["adopt", ".", "--profile", "generic", "--name", "Calc"], analyst: true })
    expect(parse("project-init", "spring")).toMatchObject({ kind: "reply" })
    expect(parse("project-init", "spring Shop --model example/model-1")).toEqual({
      kind: "run",
      args: ["init", "--profile", "spring", "--name", "Shop", "--model", "example/model-1"],
      analyst: true,
    })
  })

  test("the approver's name is everything after --by, and it is required", () => {
    expect(parse("project-approve", "02_specs/output/a.md 02_specs/output/b.md --by Ana Maria Pop")).toEqual({
      kind: "run",
      args: ["approve", "02_specs/output/a.md", "02_specs/output/b.md", "--by", "Ana Maria Pop"],
    })
    expect(parse("project-approve", "--by Ana Pop")).toEqual({ kind: "run", args: ["approve", "--by", "Ana Pop"] })
    expect(parse("project-approve", "rules --by Ana Pop")).toEqual({ kind: "run", args: ["rules", "approve", "--by", "Ana Pop"] })
    expect(parse("project-approve", "")).toEqual({ kind: "run", args: ["documents"] })
    for (const text of ["02_specs/output/a.md", "rules", "rules --by", "--by   "]) expect(parse("project-approve", text)).toMatchObject({ kind: "reply" })
    expect(parse("project-signoff", "2 --by Ana Pop")).toEqual({ kind: "run", args: ["signoff", "2", "--by", "Ana Pop"] })
    expect(parse("project-signoff", "")).toEqual({ kind: "run", args: ["signoff"] })
    expect(parse("project-signoff", "2")).toMatchObject({ kind: "reply" })
  })

  test("planning and building start in the background with the options they allow", () => {
    expect(parse("project-plan", "")).toEqual({ kind: "start", args: ["stages"], job: "plan" })
    expect(parse("project-plan", "backlog")).toEqual({ kind: "start", args: ["stage", "backlog"], job: "plan" })
    expect(parse("project-plan", "everything")).toMatchObject({ kind: "reply" })
    expect(parse("project-run", "--task LVE-02 --max-tasks 3 --dry-run")).toEqual({ kind: "start", args: ["run", "--task", "LVE-02", "--max-tasks", "3", "--dry-run"], job: "run" })
    // Nothing else reaches the command line: no --project, no --config.
    expect(parse("project-run", "--project /elsewhere")).toMatchObject({ kind: "reply" })
    expect(parse("project-unblock", "")).toMatchObject({ kind: "reply" })
    expect(parse("project-ui", "")).toEqual({ kind: "ui", args: ["ui", "--no-open", "--port", "0"] })
    expect(parse("project-ui", "--read-only")).toEqual({ kind: "ui", args: ["ui", "--no-open", "--port", "0", "--read-only"] })
    expect(parse("project-ui", "stop")).toEqual({ kind: "ui-stop" })
    expect(parse("project-ui", "--host 0.0.0.0")).toMatchObject({ kind: "reply" })
  })
})
