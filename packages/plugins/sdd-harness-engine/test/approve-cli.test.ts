import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { initProject } from "../src/scaffold.js"

// `sdd-harness documents` and `approve` (HX-13, for /project-approve): the document approval review.ts ported from
// gen-harness, which offered it on its dashboard only.

const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")
const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

describe("documents and approve", () => {
  test("lists the documents, refuses an approval without a name, approves with one as a commit", async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-approve-")))
    made.push(root)
    const env = { ...process.env, HOME: root }
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, env }).stdout.toString().trim()
    const cli = (...args: string[]) => {
      const done = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, env })
      return { code: done.exitCode, out: `${done.stdout.toString()}${done.stderr.toString()}` }
    }
    git("init", "-q", "-b", "main")
    await initProject(root, "python-unittest", "Calc", "calc", false, "example/model-1")
    const spec = "02_specs/output/orders.md"
    writeFileSync(path.join(root, spec), "Status: draft\n\n# Orders\n\n## Place {#place}\n**Covers:** req-x\n**Behaviour:** Given x, when y, then z.\n**Acceptance:**\n- z holds\n")
    git("add", "-A")
    git("commit", "-qm", "project")

    expect(cli("documents")).toEqual({ code: 0, out: `draft     ${spec}\n` })
    expect(cli("approve", spec)).toEqual({ code: 2, out: expect.stringContaining("--by NAME is required") })
    expect(cli("approve", "README.md", "--by", "Ana Pop").out).toContain("only requirement, specification and decision documents")
    expect(cli("approve", spec, "--by", "Ana Pop")).toEqual({ code: 0, out: `approved by Ana Pop: ${spec}\n` })
    expect(readFileSync(path.join(root, spec), "utf8")).toStartWith("Status: approved\n")
    expect(git("log", "-1", "--format=%B")).toContain("Approved-by: Ana Pop")
    expect(cli("documents").out).toBe(`approved  ${spec}\n`)
    expect(cli("approve", "--by", "Ana Pop").out).toBe("nothing to approve: every document named is approved already\n")
  }, 60_000)
})
