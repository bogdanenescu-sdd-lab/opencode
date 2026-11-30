import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { parseSkill } from "../catalog/domain.js"
import { createSkillCommands } from "./use-case.js"

const skill = (id: string, text: string) => parseSkill({ id, path: `/skills/${id}/SKILL.md`, text })

function fixture(existing: ReadonlyArray<string>, reserved: ReadonlySet<string> = new Set()) {
  const state = {
    existing: [...existing],
    prompts: [] as Array<{ sessionID: string; skillID: string; typed: string; block: string }>,
    warnings: [] as string[],
  }
  const commands = createSkillCommands({
    existing: () => Effect.succeed(state.existing),
    prompt: (input) => Effect.sync(() => void state.prompts.push(input)),
    prepare: (input) => Effect.succeed(input.text.replace("PREPARED", "done")),
    warn: (message) => Effect.sync(() => void state.warnings.push(message)),
    projectDirectory: "/repo",
    reserved,
  })
  const update = async (skills: Parameters<typeof commands.update>[0]) => {
    await Effect.runPromise(commands.update(skills))
    // What OpenCode would list after reloading: the names it had, plus this feature's.
    state.existing = [...new Set([...state.existing, ...commands.definitions().map((definition) => definition.name)])]
  }
  return { commands, state, update }
}

describe("createSkillCommands", () => {
  test("adds a command per skill the user may invoke, which sends the filled-in skill as a prompt", async () => {
    const f = fixture(["init"])
    await f.update([
      skill(
        "fix",
        "---\ndescription: Fixes an issue.\nargument-hint: '[issue]'\narguments: [issue]\n---\nFix issue $issue. PREPARED\n",
      ),
      skill("hidden", "---\nuser-invocable: false\n---\nNot a command.\n"),
    ])
    const definitions = f.commands.definitions()
    expect(definitions.map((definition) => [definition.name, definition.description])).toEqual([
      ["fix", "[issue] Fixes an issue."],
    ])
    await Effect.runPromise(definitions[0].execute({ sessionID: "ses_1", prompt: { text: "42" } }))
    expect(f.state.prompts).toHaveLength(1)
    expect(f.state.prompts[0].sessionID).toBe("ses_1")
    expect(f.state.prompts[0].skillID).toBe("fix")
    expect(f.state.prompts[0].typed).toBe("/fix 42")
    expect(f.state.prompts[0].block).toStartWith('<skill_content name="fix">')
    expect(f.state.prompts[0].block).toContain("Fix issue 42. done")
  })

  test("leaves a name another command has to that command, and says so once", async () => {
    const f = fixture(["review"])
    await f.update([skill("review", "Review.\n"), skill("debug", "Debug.\n")])
    await f.update([skill("review", "Review.\n"), skill("debug", "Debug.\n")])
    expect(f.commands.definitions().map((definition) => definition.name)).toEqual(["debug"])
    expect(f.state.warnings).toEqual(['Skill "review" gets no /review command: another command already has that name.'])
    expect([...f.commands.clashing()]).toEqual(["review"])
  })

  test("leaves the terminal UI's own command names alone, and says why", async () => {
    const f = fixture([], new Set(["debug"]))
    await f.update([skill("debug", "Debug.\n"), skill("fix", "Fix.\n")])
    expect(f.commands.definitions().map((definition) => definition.name)).toEqual(["fix"])
    expect(f.state.warnings).toEqual(['Skill "debug" gets no /debug command: the terminal UI has its own /debug.'])
  })

  test("keeps its own commands when OpenCode lists them back", async () => {
    const f = fixture([])
    await f.update([skill("debug", "Debug.\n")])
    await f.update([skill("debug", "Debug.\n")])
    expect(f.commands.definitions().map((definition) => definition.name)).toEqual(["debug"])
    expect(f.state.warnings).toEqual([])
  })

  test("drops the command of a skill that is gone", async () => {
    const f = fixture([])
    await f.update([skill("debug", "Debug.\n")])
    await f.update([])
    expect(f.commands.definitions()).toEqual([])
  })
})
