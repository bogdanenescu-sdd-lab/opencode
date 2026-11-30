import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { createCatalog, type ListedSkill } from "./use-case.js"

const listedSkill = (id: string, path: string, content = ""): ListedSkill => ({ id, path, name: id, content })

function fixture(files: Record<string, string>, listed: ReadonlyArray<ListedSkill>) {
  const state = { files: { ...files }, listed: [...listed], failList: false, warnings: [] as string[] }
  const catalog = createCatalog(
    {
      list: () => (state.failList ? Effect.fail(new Error("not ready")) : Effect.succeed(state.listed)),
      read: (path) => Effect.succeed(state.files[path]),
      warn: (message) => Effect.sync(() => void state.warnings.push(message)),
    },
    new Set(["arguments"]),
  )
  return { catalog, state, refresh: () => Effect.runPromise(catalog.refresh()) }
}

describe("createCatalog", () => {
  test("reads each listed skill's file, and skips files that can't be read", async () => {
    const f = fixture({ "/s/a/SKILL.md": "---\ndescription: A\n---\nbody" }, [
      listedSkill("a", "/s/a/SKILL.md"),
      listedSkill("gone", "/s/gone/SKILL.md"),
    ])
    await f.refresh()
    expect(f.catalog.all().map((spec) => spec.id)).toEqual(["a"])
    expect(f.catalog.get("a")?.description).toBe("A")
  })

  test("a skill without a file is read from the text OpenCode holds, unless that isn't loaded yet", async () => {
    const f = fixture({}, [
      {
        id: "debug",
        path: "skill://debug/SKILL.md",
        name: "Debug",
        description: "Finds bugs.",
        content: "# Debug\nSteps",
      },
      listedSkill("mcp:lazy", "skill://mcp:lazy/SKILL.md"),
    ])
    await f.refresh()
    expect(f.catalog.all().map((spec) => spec.id)).toEqual(["debug"])
    expect(f.catalog.get("debug")).toMatchObject({
      name: "Debug",
      description: "Finds bugs.",
      directory: "skill://debug",
      body: "# Debug\nSteps",
    })
  })

  test("warns once about fields it can't apply, and again only when that changes", async () => {
    const f = fixture({ "/s/a/SKILL.md": "---\narguments: [x]\nmodel: m\n---\n" }, [listedSkill("a", "/s/a/SKILL.md")])
    await f.refresh()
    await f.refresh()
    expect(f.state.warnings).toEqual(['Skill "a" (/s/a/SKILL.md): OpenCode does not apply model.'])
    f.state.files["/s/a/SKILL.md"] = "---\nmodel: m\ncontext: fork\n---\n"
    await f.refresh()
    expect(f.state.warnings.at(-1)).toBe('Skill "a" (/s/a/SKILL.md): OpenCode does not apply model, context.')
  })

  test("a skill with nothing wrong is not reported", async () => {
    const f = fixture({ "/s/a/SKILL.md": "---\nname: a\ndescription: d\narguments: [x]\n---\n" }, [
      listedSkill("a", "/s/a/SKILL.md"),
    ])
    await f.refresh()
    expect(f.state.warnings).toEqual([])
  })

  test("keeps the last list when OpenCode can't be asked", async () => {
    const f = fixture({ "/s/a/SKILL.md": "body" }, [listedSkill("a", "/s/a/SKILL.md")])
    await f.refresh()
    f.state.failList = true
    await f.refresh()
    expect(f.catalog.get("a")).toBeDefined()
  })

  test("a skill that disappears is dropped", async () => {
    const f = fixture({ "/s/a/SKILL.md": "body" }, [listedSkill("a", "/s/a/SKILL.md")])
    await f.refresh()
    f.state.listed = []
    await f.refresh()
    expect(f.catalog.all()).toEqual([])
  })
})
