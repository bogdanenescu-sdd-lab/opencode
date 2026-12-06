import { describe, expect, test } from "bun:test"
import { parseSkill, splitTools, unappliedFields } from "./domain.js"

const parse = (text: string) => parseSkill({ id: "demo", path: "/skills/demo/SKILL.md", text })

describe("parseSkill", () => {
  test("reads every documented field", () => {
    const spec = parse(`---
name: Demo
description: Does a demo.
when_to_use: When a demo is asked for.
argument-hint: "[issue] [branch]"
arguments: [issue, branch]
disable-model-invocation: true
user-invocable: false
allowed-tools: Read Grep Bash(git log:*)
disallowed-tools:
  - Write
  - Edit
model: lmstudio/example-model
effort: High
context: fork
agent: explore
background: false
paths: ["src/**/*.ts", "test/**"]
shell: bash
metadata: { owner: team }
---
Fix issue $issue on $branch.
`)
    expect(spec).toMatchObject({
      id: "demo",
      name: "Demo",
      directory: "/skills/demo",
      description: "Does a demo.",
      whenToUse: "When a demo is asked for.",
      argumentHint: "[issue] [branch]",
      arguments: ["issue", "branch"],
      disableModelInvocation: true,
      userInvocable: false,
      allowedTools: ["Read", "Grep", "Bash(git log:*)"],
      disallowedTools: ["Write", "Edit"],
      model: "lmstudio/example-model",
      effort: "high",
      context: "fork",
      agent: "explore",
      background: false,
      paths: ["src/**/*.ts", "test/**"],
      shell: "bash",
      hooks: false,
      body: "Fix issue $issue on $branch.\n",
      issues: [],
    })
  })

  test("a file without frontmatter is all body, named after its folder", () => {
    const spec = parse("Just do it.\n")
    expect(spec.name).toBe("demo")
    expect(spec.body).toBe("Just do it.\n")
    expect(spec.fields).toEqual([])
    expect(spec.userInvocable).toBe(true)
  })

  test("broken YAML keeps the body and says what is wrong", () => {
    const spec = parse("---\nname: [unclosed\n---\nBody\n")
    expect(spec.body).toBe("Body\n")
    expect(spec.issues[0]).toContain("frontmatter is not valid YAML")
  })

  test("a value of the wrong kind is left out and reported, the rest is still read", () => {
    const spec = parse("---\ndescription: ok\neffort: extreme\nbackground: maybe\narguments: { a: 1 }\nfancy: 1\n---\n")
    expect(spec.description).toBe("ok")
    expect(spec.effort).toBeUndefined()
    expect(spec.background).toBeUndefined()
    expect(spec.arguments).toEqual([])
    // Problems are listed in the order fields are read, then unknown fields.
    expect(spec.issues).toEqual([
      '"arguments" should be a list of text',
      '"effort" should be one of low, medium, high, xhigh, max',
      '"background" should be true or false',
      'unknown field "fancy"',
    ])
  })

  test("hooks are noticed even though they are not read", () => {
    expect(parse("---\nhooks:\n  PreToolUse: []\n---\n").hooks).toBe(true)
  })

  test("Windows line endings and a byte-order mark are accepted", () => {
    const spec = parse("﻿---\r\nname: Win\r\n---\r\nBody\r\n")
    expect(spec.name).toBe("Win")
    expect(spec.body).toBe("Body\r\n")
  })
})

describe("splitTools", () => {
  test("splits on spaces and commas but not inside parentheses", () => {
    expect(splitTools("Read, Bash(git diff --stat:*)  Grep")).toEqual(["Read", "Bash(git diff --stat:*)", "Grep"])
  })
})

describe("unappliedFields", () => {
  test("lists the fields neither OpenCode nor the plugin applies", () => {
    const spec = parse("---\nname: x\ndescription: y\nmodel: m\ncontext: fork\nlicense: MIT\nfancy: 1\n---\n")
    expect(unappliedFields(spec, new Set())).toEqual(["model", "context"])
    expect(unappliedFields(spec, new Set(["model"]))).toEqual(["context"])
  })
})
