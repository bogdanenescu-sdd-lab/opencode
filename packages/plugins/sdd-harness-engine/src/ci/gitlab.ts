// GitLab pipelines: green = every job of the watched stages succeeded. Ported from gen-harness ci/gitlab.py.

import { isMapping } from "../yaml.js"
import { CiBackend, type CiResult, NetworkError, result } from "./base.js"

type Job = Record<string, unknown>

export class GitlabPipelines extends CiBackend {
  override readonly tokenVar = "GITLAB_TOKEN"

  private get base() {
    return `${String(this.cfg.api).replace(/\/+$/, "")}/projects/${encodeURIComponent(String(this.cfg.project))}`
  }

  protected headers() {
    return { "PRIVATE-TOKEN": this.token() }
  }

  async wait(sha: string): Promise<CiResult> {
    const stages = Array.isArray(this.cfg.wait_stages) && this.cfg.wait_stages.length > 0 ? this.cfg.wait_stages.map(String) : ["build", "test"]
    try {
      const pipeline = await this.findPipeline(sha)
      if (!pipeline) return result(false, `no pipeline appeared for ${sha.slice(0, 8)} (is ${this.cfg.branch} the default branch?)`)
      const deadline = this.clock.now() + this.setting("timeout_seconds", 3600)
      while (true) {
        const jobs = list(await this.get(`${this.base}/pipelines/${pipeline.id}/jobs?per_page=100`))
        const watched = jobs.filter((job) => stages.includes(String(job.stage)))
        const bad = watched.filter((job) => (job.status === "failed" || job.status === "canceled") && !job.allow_failure)
        const first = bad[0]
        if (first) return result(false, `pipeline ${pipeline.id}: job ${first.name} ${first.status}`, await this.logs(bad))
        const done = watched.length > 0 && watched.every((job) => job.status === "success" || job.status === "skipped" || job.allow_failure)
        if (done && stages.every((stage) => watched.some((job) => job.stage === stage)))
          return result(true, `pipeline ${pipeline.id} green for stages ${stages.join(", ")}`)
        if (this.clock.now() >= deadline) return result(false, `pipeline ${pipeline.id} did not finish in time`)
        await this.clock.sleep(this.setting("poll_seconds", 20))
      }
    } catch (error) {
      if (error instanceof NetworkError) return result(false, `CI check failed: ${error.message}`)
      throw error
    }
  }

  private async findPipeline(sha: string) {
    const deadline = this.clock.now() + this.setting("appear_timeout", 180)
    while (true) {
      const found = list(await this.get(`${this.base}/pipelines?sha=${sha}&per_page=1`))[0]
      if (found) return found
      if (this.clock.now() >= deadline) return undefined
      await this.clock.sleep(this.setting("poll_seconds", 20))
    }
  }

  private async logs(jobs: Job[]) {
    const out: string[] = []
    for (const job of jobs.slice(0, 2)) {
      const trace = await this.get(`${this.base}/jobs/${job.id}/trace`, true).catch((error: unknown) => {
        if (error instanceof NetworkError) return "(log not available)"
        throw error
      })
      out.push(`--- job ${job.name} (${job.stage}) ---\n${Array.from(String(trace)).slice(-6000).join("")}`)
    }
    return out.join("\n")
  }
}

function list(value: unknown): Job[] {
  return Array.isArray(value) ? value.filter(isMapping) : []
}
