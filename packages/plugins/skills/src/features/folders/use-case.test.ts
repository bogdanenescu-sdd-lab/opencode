import { describe, expect, test } from "bun:test"
import path from "node:path"
import { Effect } from "effect"
import { createFolderSkills } from "./use-case.js"

const project = "/repo"
const managedRoot = "/managed/skills"

function fixture(files: Record<string, string>) {
  const scans: string[] = []
  const folders = createFolderSkills(
    {
      scan: (root) =>
        Effect.sync(() => {
          scans.push(root)
          return Object.keys(files).filter(
            (file) => path.dirname(path.dirname(file)) === root || path.dirname(file) === root,
          )
        }),
      read: (file) => Effect.succeed(files[file]),
    },
    { project, managedFolders: [managedRoot] },
  )
  return { folders, scans, run: <A>(effect: Effect.Effect<A>) => Effect.runPromise(effect) }
}

describe("createFolderSkills", () => {
  test("finds a subfolder's skills when a file there is used, and names them after the subfolder", async () => {
    const f = fixture({
      "/repo/apps/web/.claude/skills/deploy/SKILL.md": "---\ndescription: Deploys the web app.\n---\nDeploy it.\n",
    })
    expect(await f.run(f.folders.touch("ses_1", "apps/web/src/page.tsx"))).toBe(true)
    expect(f.folders.found()).toMatchObject([
      {
        id: "apps/web:deploy",
        name: "apps/web:deploy",
        description: "Deploys the web app.",
        path: "/repo/apps/web/.claude/skills/deploy/SKILL.md",
        content: "Deploy it.\n",
      },
    ])
  })

  test("reads each folder only once", async () => {
    const f = fixture({})
    await f.run(f.folders.touch("ses_1", "apps/web/a.ts"))
    const first = f.scans.length
    expect(await f.run(f.folders.touch("ses_2", "apps/web/b.ts"))).toBe(false)
    expect(f.scans.length).toBe(first)
  })

  test("a skill that the model may not load is added that way", async () => {
    const f = fixture({ "/repo/lib/.agents/skills/secret/SKILL.md": "---\ndisable-model-invocation: true\n---\nX\n" })
    await f.run(f.folders.touch("ses_1", "lib/x.ts"))
    expect(f.folders.found()[0]).toMatchObject({ id: "lib:secret", autoinvoke: false })
  })

  test("managed skills are found by their own name and answer for that ID", async () => {
    const f = fixture({
      "/managed/skills/review/SKILL.md": "---\ndescription: Company review.\n---\nReview our way.\n",
    })
    await f.run(f.folders.loadManaged())
    expect(f.folders.managed("review")).toMatchObject({ description: "Company review.", body: "Review our way.\n" })
    expect(f.folders.managed("other")).toBeUndefined()
  })

  test("a skill's paths apply once a session used a matching file, in that session only", async () => {
    const f = fixture({})
    expect(f.folders.pathsActive("ses_1", ["src/**/*.ts"])).toBe(false)
    await f.run(f.folders.touch("ses_1", "/repo/src/app.ts"))
    expect(f.folders.pathsActive("ses_1", ["src/**/*.ts"])).toBe(true)
    expect(f.folders.pathsActive("ses_2", ["src/**/*.ts"])).toBe(false)
  })
})
