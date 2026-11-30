import { cp, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { readIndex, sha256Hex } from "../remote/domain.js"
import type { Fetched } from "../remote/use-case.js"
import type { InstallPorts, SourceSkill } from "./use-case.js"

/** Where a repository or folder may keep its skills, besides holding one skill itself. */
const skillParents = ["skills", ".claude/skills", ".agents/skills", ".opencode/skills", "."]

const isFolder = (target: string) =>
  Effect.tryPromise(() => stat(target)).pipe(
    Effect.map((info) => info.isDirectory()),
    Effect.orElseSucceed(() => false),
  )
const exists = (target: string) =>
  Effect.tryPromise(() => stat(target)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

const fromFolder = (folder: string) =>
  Effect.tryPromise(async (): Promise<ReadonlyArray<SourceSkill>> => {
    if (await Bun.file(path.join(folder, "SKILL.md")).exists()) return [{ name: path.basename(folder), folder }]
    const found = new Map<string, SourceSkill>()
    for (const parent of skillParents) {
      const directory = path.join(folder, parent)
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (!entry.isDirectory() || found.has(entry.name)) continue
        const skill = path.join(directory, entry.name)
        if (await Bun.file(path.join(skill, "SKILL.md")).exists())
          found.set(entry.name, { name: entry.name, folder: skill })
      }
    }
    return [...found.values()]
  })

/** Clones with `git clone --depth 1`, run without a shell, into a temporary folder removed afterwards. */
function withClone(options: { readonly timeoutMs: number }) {
  return <A, E>(url: string, use: (folder: string) => Effect.Effect<A, E>) =>
    Effect.acquireUseRelease(
      Effect.tryPromise(() => mkdtemp(path.join(tmpdir(), "skills-install-"))),
      (folder) =>
        Effect.tryPromise(async () => {
          const child = Bun.spawn(["git", "clone", "--depth", "1", "--", url, folder], {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "pipe",
            timeout: options.timeoutMs,
            env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
          })
          const [stderr, code] = await Promise.all([new Response(child.stderr).text(), child.exited])
          if (code !== 0) throw new Error(`git clone ${url} failed: ${stderr.trim().split("\n").at(-1) ?? code}`)
        }).pipe(Effect.andThen(use(folder))),
      (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
    )
}

/** Downloads every skill of a web skill index, checking sha256 and size as the web skills feature does. */
function fromIndex(fetch: (url: string) => Effect.Effect<Fetched, unknown>, maxFileBytes: number) {
  return (url: string) =>
    Effect.gen(function* () {
      const base = url.endsWith("index.json") ? url.slice(0, -"index.json".length) : url
      const index = yield* fetch(new URL("index.json", base).href)
      const json = decodeJson(new TextDecoder().decode(index.body))
      if (Option.isNone(json)) return yield* Effect.fail(new Error(`${base}index.json is not valid JSON`))
      const read = readIndex(json.value, base, { maxFiles: 100 })
      if (!read.ok) return yield* Effect.fail(new Error(read.error))
      return yield* Effect.forEach(read.skills, (skill) =>
        Effect.forEach(skill.files, (file) =>
          fetch(file.url).pipe(
            Effect.flatMap((response) => {
              if (response.body.byteLength > maxFileBytes)
                return Effect.fail(new Error(`${skill.name}/${file.path} is larger than ${maxFileBytes} bytes`))
              if (file.sha256 !== undefined && sha256Hex(response.body) !== file.sha256)
                return Effect.fail(new Error(`${skill.name}/${file.path} does not match its sha256`))
              return Effect.succeed([file.path, response.body] as const)
            }),
          ),
        ).pipe(Effect.map((files): SourceSkill => ({ name: skill.name, files: new Map(files) }))),
      )
    })
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

/** Copies a skill into a new folder first, which then takes the old one's place. `.git` is left out. */
const place = (target: string, skill: SourceSkill) =>
  Effect.tryPromise(async () => {
    const token = crypto.randomUUID()
    const staging = `${target}.new-${token}`
    const old = `${target}.old-${token}`
    try {
      await mkdir(path.dirname(target), { recursive: true })
      if ("folder" in skill)
        await cp(skill.folder, staging, { recursive: true, filter: (source) => path.basename(source) !== ".git" })
      else
        for (const [file, bytes] of skill.files) {
          const destination = path.join(staging, file)
          if (!destination.startsWith(`${staging}${path.sep}`)) throw new Error(`unsafe path ${file}`)
          await mkdir(path.dirname(destination), { recursive: true })
          await writeFile(destination, bytes)
        }
      await rename(target, old).catch(() => undefined)
      await rename(staging, target)
      await rm(old, { recursive: true, force: true })
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  })

export function fileSystemPorts(options: {
  readonly fetch: (url: string) => Effect.Effect<Fetched, unknown>
  readonly maxFileBytes: number
  readonly cloneTimeoutMs: number
}): InstallPorts {
  return {
    isFolder,
    fromFolder,
    withClone: withClone({ timeoutMs: options.cloneTimeoutMs }),
    fromIndex: fromIndex(options.fetch, options.maxFileBytes),
    place,
    exists,
    remove: (target) => Effect.tryPromise(() => rm(target, { recursive: true, force: true })),
    readText: (file) => Effect.tryPromise(() => Bun.file(file).text()).pipe(Effect.orElseSucceed(() => undefined)),
    writeText: (file, text) =>
      Effect.tryPromise(async () => {
        await mkdir(path.dirname(file), { recursive: true })
        await writeFile(file, text)
      }),
    now: () => new Date().toISOString(),
  }
}
