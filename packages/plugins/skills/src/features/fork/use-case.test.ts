import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { parseSkill } from "../catalog/domain.js"
import { createForkRunner } from "./use-case.js"

const skill = (frontmatter: string) =>
  parseSkill({ id: "audit", path: "/s/audit/SKILL.md", text: `---\ncontext: fork\n${frontmatter}---\nAudit it.\n` })

function fixture(options: { failCreate?: boolean; answer?: string } = {}) {
  const calls = {
    created: [] as Array<Record<string, unknown>>,
    activated: [] as Array<[string, string]>,
    prompted: [] as Array<[string, string]>,
    waited: [] as string[],
  }
  const run = createForkRunner<string, string, string>({
    parentOf: () => Effect.succeed({ model: "parent-model", location: "/repo" }),
    parseModel: (text) => `ref:${text}`,
    create: (input) =>
      options.failCreate
        ? Effect.fail(new Error("unknown agent"))
        : Effect.sync(() => {
            calls.created.push(input)
            return "child_1"
          }),
    activate: (sessionID, skillID) => void calls.activated.push([sessionID, skillID]),
    prompt: (sessionID, text) => Effect.sync(() => void calls.prompted.push([sessionID, text])),
    wait: (sessionID) => Effect.sync(() => void calls.waited.push(sessionID)),
    messages: () =>
      Effect.succeed([{ type: "assistant", content: [{ type: "text", text: options.answer ?? "Found 2 issues." }] }]),
  })
  return {
    run: (spec: ReturnType<typeof skill>) => Effect.runPromise(run({ parentID: "ses_1", skill: spec, text: "TEXT" })),
    calls,
  }
}

describe("createForkRunner", () => {
  test("in the background, starts a child of the session with the parent's model and the general agent", async () => {
    const f = fixture()
    expect(await f.run(skill(""))).toEqual({
      kind: "started",
      text: 'The "audit" skill is running as a subagent. Its result will arrive when it finishes.',
    })
    expect(f.calls.created).toEqual([
      {
        parentID: "ses_1",
        location: "/repo",
        title: "/audit",
        agent: "general",
        model: "parent-model",
        permissions: [],
      },
    ])
    expect(f.calls.activated).toEqual([["child_1", "audit"]])
    expect(f.calls.prompted).toEqual([["child_1", "TEXT"]])
    expect(f.calls.waited).toEqual([])
  })

  test("without the background, waits in a separate session and returns the answer", async () => {
    const f = fixture()
    expect(await f.run(skill("background: false\n"))).toEqual({
      kind: "finished",
      text: 'Result of the "audit" skill, run as a subagent:\n\nFound 2 issues.',
    })
    expect(f.calls.created[0]).not.toHaveProperty("parentID")
    expect(f.calls.created[0]).toMatchObject({ location: "/repo" })
    expect(f.calls.waited).toEqual(["child_1"])
  })

  test("uses the skill's model and agent, and denies its disallowed tools in the child", async () => {
    const f = fixture()
    await f.run(skill("model: lmstudio/big\nagent: explore\ndisallowed-tools: Write Bash(rm:*)\n"))
    expect(f.calls.created[0]).toMatchObject({
      agent: "explore",
      model: "ref:lmstudio/big",
      permissions: [
        { action: "edit", resource: "*", effect: "deny" },
        { action: "shell", resource: "rm *", effect: "deny" },
      ],
    })
  })

  test("a failure is reported, not raised", async () => {
    const f = fixture({ failCreate: true })
    expect(await f.run(skill(""))).toEqual({
      kind: "finished",
      text: 'The "audit" skill, run as a subagent, failed: unknown agent',
    })
  })
})
