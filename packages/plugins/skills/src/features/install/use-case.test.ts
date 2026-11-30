import { describe, expect, test } from "bun:test"
import path from "node:path"
import { Effect } from "effect"
import { manifestName } from "./domain.js"
import { createInstaller, type SourceSkill } from "./use-case.js"

const folders = { project: "/repo/.opencode/skills", user: "/home/.config/opencode/skills", cwd: "/repo" }

/** A file system in memory: folders that exist, files' text, and where skills were placed. */
function fixture(sources: Record<string, ReadonlyArray<SourceSkill>>, existing: ReadonlyArray<string> = []) {
  const state = {
    files: new Map<string, string>(),
    placed: new Map<string, string>(),
    removed: [] as string[],
    cloned: [] as string[],
    cloneOpen: false,
  }
  const installer = createInstaller(
    {
      isFolder: (target) => Effect.succeed(target in sources),
      fromFolder: (folder) => Effect.succeed(sources[folder] ?? []),
      withClone: (url, use) =>
        Effect.suspend((): Effect.Effect<Effect.Success<ReturnType<typeof use>>, unknown> => {
          state.cloned.push(url)
          if (!(url in sources)) return Effect.fail(new Error(`git clone ${url} failed: not found`))
          state.cloneOpen = true
          return use(url).pipe(Effect.ensuring(Effect.sync(() => void (state.cloneOpen = false))))
        }),
      fromIndex: (url) => Effect.succeed(sources[url] ?? []),
      // A skill from a clone has to be copied while the clone is still there.
      place: (target, skill) =>
        "folder" in skill && skill.folder.startsWith("https://") && !state.cloneOpen
          ? Effect.fail(new Error(`${skill.folder} is gone`))
          : Effect.sync(() => void state.placed.set(target, skill.name)),
      exists: (target) => Effect.succeed(existing.includes(target) || state.placed.has(target)),
      remove: (target) => Effect.sync(() => void state.removed.push(target)),
      readText: (file) => Effect.succeed(state.files.get(file)),
      writeText: (file, text) => Effect.sync(() => void state.files.set(file, text)),
      now: () => "2026-11-30T12:00:00.000Z",
    },
    folders,
  )
  return {
    state,
    run: (text: string) => Effect.runPromise(installer.run(text)).then((reply) => reply.text),
    summary: (text: string) => Effect.runPromise(installer.run(text)).then((reply) => reply.summary),
    installed: () => Effect.runPromise(installer.installed()),
  }
}

const skill = (name: string, from = "/src"): SourceSkill => ({ name, folder: `${from}/${name}` })

describe("createInstaller", () => {
  test("installs a folder's skills into the project and records them", async () => {
    const f = fixture({ "/repo/vendor": [skill("deploy"), skill("lint")] })
    expect(await f.run("install vendor")).toBe(
      [
        "Skills from vendor (project):",
        "- deploy: installed in /repo/.opencode/skills/deploy",
        "- lint: installed in /repo/.opencode/skills/lint",
      ].join("\n"),
    )
    const manifest = JSON.parse(f.state.files.get(path.join(folders.project, manifestName)) ?? "{}")
    expect(manifest.skills.deploy).toEqual({ source: "/repo/vendor", installedAt: "2026-11-30T12:00:00.000Z" })
  })

  test("installs from a repository for the user, one skill when asked", async () => {
    const repo = "https://github.com/acme/skills.git"
    const f = fixture({ [repo]: [skill("deploy", repo), skill("lint", repo)] })
    const reply = await f.run("install https://github.com/acme/skills.git --user --skill lint")
    expect(reply).toContain("- lint: installed in /home/.config/opencode/skills/lint")
    expect([...f.state.placed.keys()]).toEqual(["/home/.config/opencode/skills/lint"])
  })

  test("never overwrites a skill it didn't install", async () => {
    const f = fixture({ "/repo/vendor": [skill("deploy")] }, ["/repo/.opencode/skills/deploy"])
    expect(await f.run("install vendor")).toContain("deploy: skipped, /repo/.opencode/skills/deploy already exists")
    expect(f.state.placed.size).toBe(0)
  })

  test("lists, updates from the recorded source, and removes only what it installed", async () => {
    const f = fixture({ "/repo/vendor": [skill("deploy")] })
    await f.run("install vendor")
    expect(await f.run("list")).toBe(
      "Installed with /skill:\n- deploy (project) from /repo/vendor, installed 2026-11-30T12:00:00.000Z",
    )
    expect(await f.run("update deploy")).toContain("- deploy: installed in /repo/.opencode/skills/deploy")
    expect(await f.run("remove other")).toBe('"other" wasn\'t installed with /skill, so it was left alone.')
    expect(await f.run("remove deploy")).toBe("Removed deploy (project).")
    expect(f.state.removed).toEqual(["/repo/.opencode/skills/deploy"])
    expect(await f.run("list")).toBe("No skills were installed with /skill.")
  })

  test("an error's cause is what the reply says", async () => {
    const f = fixture({ "/repo/vendor": [skill("deploy")] })
    const run = createInstaller(
      {
        isFolder: () => Effect.succeed(true),
        fromFolder: () => Effect.fail(new Error("wrapper", { cause: new Error("permission denied") })),
        withClone: () => Effect.die("unused"),
        fromIndex: () => Effect.die("unused"),
        place: () => Effect.void,
        exists: () => Effect.succeed(false),
        remove: () => Effect.void,
        readText: () => Effect.succeed(undefined),
        writeText: () => Effect.void,
        now: () => "",
      },
      folders,
    )
    expect((await Effect.runPromise(run.run("install vendor"))).text).toBe("/skill failed: permission denied")
    expect(f.state.placed.size).toBe(0)
  })

  test("reports failures and refuses sources that look like options", async () => {
    const f = fixture({})
    expect(await f.run("install https://github.com/acme/missing.git")).toBe(
      "/skill failed: git clone https://github.com/acme/missing.git failed: not found",
    )
    expect(await f.run("install --upload-pack=evil")).toContain("Say what to install.")
    expect(f.state.cloned).toEqual(["https://github.com/acme/missing.git"])
  })

  test("sums each reply up in one line", async () => {
    const f = fixture({ "/repo/vendor": [skill("deploy"), skill("lint")] })
    expect(await f.summary("list")).toBe("none installed")
    expect(await f.summary("install vendor")).toBe("installed deploy, lint")
    expect(await f.summary("list")).toBe("2 installed")
    expect((await f.installed()).map((entry) => [entry.name, entry.scope, entry.source])).toEqual([
      ["deploy", "project", "/repo/vendor"],
      ["lint", "project", "/repo/vendor"],
    ])
    expect(await f.summary("update lint")).toBe("updated lint")
    expect(await f.summary("remove lint")).toBe("Removed lint (project).")
    expect(await f.summary("zap")).toBe("how to use it")
  })

  test("says when a source has no skills, and how to use the command", async () => {
    const f = fixture({ "/repo/empty": [] })
    expect(await f.run("install empty")).toBe("No skills found in empty.")
    expect(await f.run("")).toContain("/skill install <git URL | index URL | folder>")
  })
})
