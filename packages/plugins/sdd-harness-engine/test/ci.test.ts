import { afterAll, describe, expect, test } from "bun:test"
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { CiBackend, CiResult } from "../src/ci/base.js"
import { result } from "../src/ci/base.js"
import { GithubActions } from "../src/ci/github.js"
import { GitlabPipelines } from "../src/ci/gitlab.js"
import { make } from "../src/ci/index.js"
import type { Clock } from "../src/clock.js"
import { loadConfig } from "../src/config.js"
import { Orchestrator } from "../src/orchestrator.js"
import { approveRules } from "../src/review.js"
import { CI_PENDING, DONE, PENDING, State } from "../src/state.js"
import { CiHalt } from "../src/steps.js"

// Ported from gen-harness's test_ci_init_cli (the backends) and test_safety.CiGate (the CI step in a run).

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

/** A clock that only moves when the code under test sleeps. */
function virtualClock(): Clock & { t: number } {
  const clock = { t: 0, now: () => clock.t, sleep: async (seconds: number) => void (clock.t += seconds) }
  return clock
}

function backend<T extends GitlabPipelines | GithubActions>(Kind: new (root: string, cfg: Record<string, unknown>, clock: Clock) => T, cfg: Record<string, unknown>, script: (url: string, raw: boolean) => unknown) {
  const ci = new Kind("/", cfg, virtualClock())
  ci.get = async (url, raw = false) => script(url, raw)
  return ci
}

describe("GitLab pipelines", () => {
  const CFG = { api: "http://x/api/v4", project: "g/p", branch: "main", wait_stages: ["build", "test"], appear_timeout: 60, timeout_seconds: 600, poll_seconds: 5 }

  test("green when every job of the watched stages succeeded", async () => {
    const ci = backend(GitlabPipelines, CFG, (url) =>
      url.includes("/pipelines?sha")
        ? [{ id: 7 }]
        : [
            { stage: "build", status: "success", name: "b" },
            { stage: "test", status: "success", name: "t" },
            { stage: "deploy", status: "running", name: "d" },
          ],
    )
    expect((await ci.wait("abcdef123")).ok).toBe(true)
  })

  test("red, with the log of the failed job", async () => {
    const ci = backend(GitlabPipelines, CFG, (url) => {
      if (url.includes("/pipelines?sha")) return [{ id: 7 }]
      if (url.endsWith("/trace")) return "boom in job"
      return [{ stage: "test", status: "failed", name: "t", id: 3 }]
    })
    const res = await ci.wait("abcdef123")
    expect([res.ok, res.summary]).toEqual([false, "pipeline 7: job t failed"])
    expect(res.detail).toContain("boom in job")
  })

  test("no pipeline appearing times out", async () => {
    const res = await backend(GitlabPipelines, CFG, () => []).wait("abcdef123")
    expect([res.ok, res.summary]).toEqual([false, "no pipeline appeared for abcdef12 (is main the default branch?)"])
  })

  test("the project is addressed by its encoded path", async () => {
    const seen: string[] = []
    await backend(GitlabPipelines, CFG, (url) => {
      seen.push(url)
      return []
    }).wait("abcdef123")
    expect(seen[0]).toBe("http://x/api/v4/projects/g%2Fp/pipelines?sha=abcdef123&per_page=1")
  })

  test("a missing token is a failed check, not a crash", async () => {
    const res = await new GitlabPipelines("/", { ...CFG, token_var: "SDD_TEST_NO_SUCH_TOKEN" }, virtualClock()).wait("abcdef123")
    expect([res.ok, res.summary]).toEqual([false, "CI check failed: SDD_TEST_NO_SUCH_TOKEN is not set (environment or .env)"])
  })
})

describe("GitHub Actions", () => {
  const CFG = { project: "o/r", branch: "main", appear_timeout: 60, timeout_seconds: 600, poll_seconds: 5 }

  test("green when every run completed successfully", async () => {
    const ci = backend(GithubActions, CFG, () => ({ workflow_runs: [{ id: 1, name: "ci", status: "completed", conclusion: "success" }] }))
    expect((await ci.wait("abcdef123")).ok).toBe(true)
  })

  test("waits while in progress, then reports the failure with its logs", async () => {
    let calls = 0
    const ci = backend(GithubActions, CFG, (url) => {
      if (url.includes("/actions/runs?")) {
        calls += 1
        return { workflow_runs: [{ id: 1, name: "ci", status: calls < 3 ? "in_progress" : "completed", conclusion: calls < 3 ? null : "failure" }] }
      }
      if (url.endsWith("/jobs")) return { jobs: [{ id: 9, name: "build", conclusion: "failure" }] }
      return "compile error here"
    })
    const res = await ci.wait("abcdef123")
    expect([res.ok, res.summary]).toEqual([false, "workflow ci: failure"])
    expect(res.detail).toContain("compile error here")
  })

  test("only the named workflows count: none of them appearing is not green", async () => {
    const ci = backend(GithubActions, { ...CFG, workflows: ["deploy"] }, () => ({
      workflow_runs: [{ id: 1, name: "lint", status: "completed", conclusion: "failure" }],
    }))
    expect((await ci.wait("abcdef123")).ok).toBe(false)
  })
})

describe("factory", () => {
  test("off is none, and an unknown backend is refused", () => {
    expect(make("/", { enabled: false }, virtualClock())).toBeUndefined()
    expect(() => make("/", { enabled: true, backend: "nope" }, virtualClock())).toThrow("unknown ci.backend 'nope' (known: gitlab, github)")
  })
})

/** A pipeline that is green or red, recording which commits it was asked about. */
class FakeCi implements Pick<CiBackend, "push" | "wait"> {
  waited: string[] = []
  constructor(readonly green: boolean) {}
  async push() {
    return undefined
  }
  async wait(sha: string): Promise<CiResult> {
    this.waited.push(sha)
    return result(this.green, this.green ? "pipeline green" : "job test failed", "log")
  }
}

describe("CI in a run", () => {
  const SCENARIOS = path.resolve(import.meta.dir, "..", "..", "sdd-harness-eval", "scenarios")

  /** The provider-failure scenario's project, with dry-run patches that build PRV-01 and PRV-02. */
  async function project() {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-ci-")))
    made.push(root)
    for (const layer of ["d1-build", "d6-provider-failures"]) cpSync(path.join(SCENARIOS, layer, "project"), root, { recursive: true })
    const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root })
    git("init", "-q", "-b", "main")
    git("add", "-A")
    git("commit", "-qm", "baseline")
    const cfg = await loadConfig(root, { overrides: { ci: { fix_rounds: 0 } } })
    await approveRules(root, cfg, new State(path.join(root, ".harness", "state")), "eval")
    mkdirSync(path.join(root, ".harness", "fixtures"), { recursive: true })
    for (const n of [1, 2]) {
      const test = `import unittest\n\nfrom p${n} import f${n}\n\n\nclass F${n}Test(unittest.TestCase):\n    def test_1(self):\n        self.assertEqual(f${n}(), ${n})\n`
      writeFileSync(path.join(root, ".harness", "fixtures", `PRV-0${n}.patch`), patch({ [`p${n}.py`]: `def f${n}():\n    return ${n}\n`, [`tests/test_p${n}.py`]: test }))
    }
    return { root, cfg }
  }

  test("a red pipeline stops the run, and a restart checks it again before new work", async () => {
    const { root, cfg } = await project()
    const red = await Orchestrator.create(root, cfg, true, { ci: new FakeCi(false) })
    expect(red.run(false, false, undefined, 0)).rejects.toThrow(CiHalt)
    await Bun.sleep(0)
    expect([red.state.status("PRV-01"), red.state.status("PRV-02")]).toEqual([CI_PENDING, PENDING])

    const stillRed = await Orchestrator.create(root, cfg, true, { ci: new FakeCi(false) })
    expect(stillRed.run(false, false, undefined, 0)).rejects.toThrow(CiHalt)
    await Bun.sleep(0)
    expect(stillRed.state.status("PRV-02")).toBe(PENDING)

    const ci = new FakeCi(true)
    const fixed = await Orchestrator.create(root, cfg, true, { ci })
    expect(await fixed.run(false, false, undefined, 1)).toBe(0)
    expect([fixed.state.status("PRV-01"), fixed.state.status("PRV-02")]).toEqual([DONE, DONE])
    // The pending commit and the next task were both checked.
    expect(ci.waited).toHaveLength(2)
  }, 120_000)
})

/** A git patch that adds these files. */
function patch(files: Record<string, string>) {
  return Object.entries(files)
    .map(([file, text]) => {
      const lines = text.split("\n").slice(0, -1)
      return `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join("\n")}\n`
    })
    .join("")
}
