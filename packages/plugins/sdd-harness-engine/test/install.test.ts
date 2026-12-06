import { afterAll, describe, expect, test } from "bun:test"
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

// HX-16: the harness as a release ships it. With an OpenCode binary in SDD_OPENCODE_BIN (one of this fork's
// releases), install-sdd.sh --project installs it and the harness from a local copy of a release into a throwaway HOME, and the
// installed `sdd-harness` builds a small python-unittest project with the dry-run model. Needs python3, git and an
// OpenCode binary for this machine, so it runs only when asked.

const REPO = path.resolve(import.meta.dir, "..", "..", "..", "..")
const BUNDLE = path.join(import.meta.dir, "..", "script", "bundle.ts")
const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function sh(command: string, cwd: string, env: Record<string, string> = {}) {
  const done = Bun.spawnSync(["bash", "-c", command], { cwd, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", ...env } })
  return { code: done.exitCode, out: `${done.stdout.toString()}${done.stderr.toString()}` }
}

describe.skipIf(!process.env.SDD_OPENCODE_BIN)("an installed harness", () => {
  test("install-sdd.sh --project installs the launcher, and it builds a project end to end", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-install-")))
    made.push(root)
    const release = path.join(root, "release")
    const home = path.join(root, "home")
    const bundle = path.join(root, "bundle")
    for (const folder of [release, home]) mkdirSync(folder)
    const platform = `${process.platform === "darwin" ? "darwin" : "linux"}-${process.arch === "arm64" ? "arm64" : "x64"}`
    copyFileSync(String(process.env.SDD_OPENCODE_BIN), path.join(release, "opencode"))
    chmodSync(path.join(release, "opencode"), 0o755)
    expect(sh(`bun ${BUNDLE} ${bundle}`, root, { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` }).code).toBe(0)
    const pack = sh(
      `tar -czf opencode-${platform}.tar.gz opencode && rm opencode && tar -czf opencode-harness.tar.gz -C ${bundle} . && shasum -a 256 *.tar.gz > checksums.txt`,
      release,
    )
    expect(pack).toEqual({ code: 0, out: "" })

    const install = sh(`bash ${path.join(REPO, "install-sdd.sh")} --version sdd-v0.0.0-test --project --no-plugins --no-modify-path`, root, {
      HOME: home,
      SHELL: "/bin/bash",
      OPENCODE_SDD_BASE_URL: `file://${release}`,
    })
    expect([install.code, install.out]).toEqual([0, expect.stringContaining("Installed the project tool (7 stacks)")])

    const project = path.join(home, "calc")
    mkdirSync(project)
    const env = { HOME: home, PATH: `${path.join(home, ".opencode", "bin")}:/usr/bin:/bin:/usr/sbin:/sbin`, LANG: "en_US.UTF-8" }
    const git = "git -c user.name=t -c user.email=t@t"
    expect(sh(`git init -q -b main && ${git} commit -q --allow-empty -m start && sdd-harness init --profile python-unittest --name Calc --package calc --model example/model-1`, project, env).code).toBe(0)
    writeFileSync(
      path.join(project, "03_backlog", "backlog.yaml"),
      'version: 1\ntasks:\n  - id: CAL-01\n    title: Add two numbers\n    phase: 1\n    kind: implement\n    goal: add(a, b) returns the sum of a and b.\n    acceptance:\n      - "add(1, 2) returns 3"\n    paths: [calc.py, tests/**]\n    tests: test_calc.py\n    splittable: false\n',
    )
    // What the dry-run model applies: made by git, so the empty tests/__init__.py is part of it.
    const fixture = [
      "mkdir -p tests .harness/fixtures",
      "printf 'def add(a, b):\\n    return a + b\\n' > calc.py && : > tests/__init__.py",
      "printf 'import unittest\\n\\nfrom calc import add\\n\\n\\nclass TestAdd(unittest.TestCase):\\n    def test_add(self):\\n        self.assertEqual(add(1, 2), 3)\\n' > tests/test_calc.py",
      "git add -N calc.py tests && git diff --binary > .harness/fixtures/CAL-01.patch && git rm -q --cached -r calc.py tests && rm -rf calc.py tests",
      `git add -A && ${git} commit -qm project`,
    ].join(" && ")
    expect(sh(fixture, project, env).code).toBe(0)
    expect(sh("sdd-harness validate", project, env).out).toContain("backlog OK: 1 tasks")
    const run = sh("sdd-harness run --dry-run --once", project, env)
    expect([run.code, run.out]).toEqual([0, expect.stringContaining("CAL-01")])
    expect(sh("sdd-harness status", project, env).out).toContain("DONE=1")
    expect(sh("git log --format=%s -1", project, env).out.trim()).toBe("[CAL-01] Add two numbers")

    const removed = sh(`bash ${path.join(REPO, "install-sdd.sh")} --uninstall`, root, { HOME: home, SHELL: "/bin/bash" })
    expect(removed.code).toBe(0)
    expect(sh("ls -A .opencode 2>/dev/null; true", home).out.trim()).toBe("")
  }, 600_000)
})
