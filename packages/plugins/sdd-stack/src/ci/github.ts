// GitHub Actions: green = every workflow run of the commit finished with success (or skipped, neutral). Ported from
// gen-harness ci/github.py.
//
// config: api (default https://api.github.com), project ("owner/repo"), branch, remote, poll_seconds, appear_timeout,
// timeout_seconds, workflows (optional list of workflow names to watch; default all runs of the commit).

import { isMapping } from "../yaml.js"
import { CiBackend, type CiResult, NetworkError, result } from "./base.js"

const GOOD = ["success", "skipped", "neutral"]

type Run = Record<string, unknown>

export class GithubActions extends CiBackend {
  override readonly tokenVar = "GITHUB_TOKEN"

  private get base() {
    return `${String(this.cfg.api || "https://api.github.com").replace(/\/+$/, "")}/repos/${this.cfg.project}`
  }

  protected headers() {
    return { Authorization: `Bearer ${this.token()}`, Accept: "application/vnd.github+json" }
  }

  async wait(sha: string): Promise<CiResult> {
    try {
      if (!(await this.waitForRuns(sha))) return result(false, `no workflow run appeared for ${sha.slice(0, 8)}`)
      const deadline = this.clock.now() + this.setting("timeout_seconds", 3600)
      while (true) {
        const runs = await this.runs(sha)
        const bad = runs.find((run) => run.status === "completed" && !GOOD.includes(String(run.conclusion)))
        if (bad) return result(false, `workflow ${bad.name}: ${bad.conclusion ?? "None"}`, await this.logs(bad))
        if (runs.length > 0 && runs.every((run) => run.status === "completed")) return result(true, `${runs.length} workflow run(s) green for ${sha.slice(0, 8)}`)
        if (this.clock.now() >= deadline) return result(false, "workflow runs did not finish in time")
        await this.clock.sleep(this.setting("poll_seconds", 20))
      }
    } catch (error) {
      if (error instanceof NetworkError) return result(false, `CI check failed: ${error.message}`)
      throw error
    }
  }

  private async runs(sha: string): Promise<Run[]> {
    const answer = await this.get(`${this.base}/actions/runs?head_sha=${sha}&per_page=50`)
    const runs = isMapping(answer) && Array.isArray(answer.workflow_runs) ? answer.workflow_runs.filter(isMapping) : []
    const names = Array.isArray(this.cfg.workflows) ? this.cfg.workflows.map(String) : []
    return runs.filter((run) => names.length === 0 || names.includes(String(run.name)))
  }

  private async waitForRuns(sha: string) {
    const deadline = this.clock.now() + this.setting("appear_timeout", 180)
    while (true) {
      if ((await this.runs(sha)).length > 0) return true
      if (this.clock.now() >= deadline) return false
      await this.clock.sleep(this.setting("poll_seconds", 20))
    }
  }

  private async logs(run: Run) {
    // Logs help the fix round; without them the summary still says what failed.
    try {
      const answer = await this.get(`${this.base}/actions/runs/${run.id}/jobs`)
      const jobs = isMapping(answer) && Array.isArray(answer.jobs) ? answer.jobs.filter(isMapping) : []
      const out: string[] = []
      for (const job of jobs.filter((item) => !GOOD.includes(String(item.conclusion))).slice(0, 2)) {
        const text = await this.get(`${this.base}/actions/jobs/${job.id}/logs`, true).catch((error: unknown) => {
          if (error instanceof NetworkError) return "(log not available)"
          throw error
        })
        out.push(`--- job ${job.name} ---\n${Array.from(String(text)).slice(-6000).join("")}`)
      }
      return out.join("\n")
    } catch (error) {
      if (error instanceof NetworkError) return "(log not available)"
      throw error
    }
  }
}
