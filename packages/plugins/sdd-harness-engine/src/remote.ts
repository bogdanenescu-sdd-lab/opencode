// Working with a team through a shared repository (`git.remote`). Ported from gen-harness remote.py.
//
// The harness runs on one machine; the others take part through the remote:
//   * before each task the run fetches the remote's inbox branch and applies what is new there, exactly like the local
//     inbox: a colleague changes requirements, documents or approvals in a clone and pushes them with
//     `git push <remote> HEAD:<inbox_branch>`. Rules that arrive this way still wait for approval on the runner, even
//     when a lock file comes with them: an approval of rules is never taken from the remote.
//   * with `git.push_after_task` the run pushes its branch after every task, so the others see the work as it grows.
//
// A remote that cannot be reached never stops the run: it is recorded once and tried again before the next task.

import { NO_HOOKS } from "./git.js"
import type { Git } from "./gitops.js"
import { enforced, lockPath } from "./governance.js"
import { isMapping } from "./yaml.js"

type Log = (event: string, task: string | null, fields?: Record<string, unknown>) => void

export class Remote {
  readonly name: string
  readonly inbox: string
  readonly pushAfterTask: boolean
  readonly pushBranch: string
  readonly lock: string
  down = false

  constructor(
    readonly git: Git,
    cfg: Record<string, unknown>,
    readonly log: Log,
  ) {
    const settings = isMapping(cfg.git) ? cfg.git : {}
    this.name = String(settings.remote || "")
    this.inbox = String(settings.inbox_branch || "inbox")
    this.pushAfterTask = Boolean(settings.push_after_task)
    this.pushBranch = String(settings.push_branch || "")
    this.lock = enforced(cfg) ? lockPath(cfg) : ""
  }

  private run(args: string[], timeoutSeconds = 300) {
    const done = Bun.spawnSync(["git", ...NO_HOOKS, ...args], { cwd: this.git.root, timeout: timeoutSeconds * 1000 })
    const timedOut = done.exitCode === null
    return { code: timedOut ? 124 : done.exitCode, stdout: done.stdout.toString(), stderr: timedOut ? "timed out" : done.stderr.toString() }
  }

  private report(what: string, proc: { stdout: string; stderr: string }) {
    // Once, not before every task.
    if (!this.down) {
      this.log("remote_unreachable", null, { remote: this.name, during: what, error: Array.from((proc.stderr || proc.stdout).trim()).slice(-400).join("") })
      console.log(`[remote] ${what} failed; the run goes on and tries again later`)
    }
    this.down = true
  }

  /** Applies what colleagues pushed to the remote's inbox branch; the short ids that were applied. */
  async pullInbox() {
    if (!this.name) return []
    const exists = this.run(["ls-remote", "--exit-code", "--heads", this.name, this.inbox], 120)
    // Reachable; nobody pushed an inbox yet.
    if (exists.code === 2) {
      this.down = false
      return []
    }
    const ref = `refs/remotes/${this.name}/${this.inbox}`
    const fetched = exists.code !== 0 ? exists : this.run(["fetch", "--no-tags", this.name, `+refs/heads/${this.inbox}:${ref}`])
    if (fetched.code !== 0) {
      this.report("fetching the inbox", fetched)
      return []
    }
    this.down = false
    const before = this.git.head()
    const applied = await this.git.applyInbox("", ref)
    if (applied.length > 0) this.refuseApproval(before)
    return applied
  }

  /**
   * Rules are approved by a person on the machine that runs the harness. A lock file that arrived from the remote is
   * put back to what it was, so the changed rules wait for that approval: whoever can push to the inbox branch cannot
   * approve rules, and neither can a model that found a way to push.
   */
  private refuseApproval(before: string) {
    if (!this.lock || !this.run(["diff", "--name-only", before, "HEAD", "--", this.lock]).stdout.trim()) return
    if (this.git.show(before, this.lock) === undefined) this.run(["rm", "-q", "-f", "--", this.lock])
    else this.run(["checkout", before, "--", this.lock])
    this.run([
      ...this.git.identity,
      "commit",
      "-q",
      "-m",
      "Rule approval from the remote inbox not accepted\n\nRules are approved on the machine that runs the harness.",
      "--",
      this.lock,
    ])
    this.log("remote_approval_refused", null, { remote: this.name, lock: this.lock })
    console.log("[remote] a rule approval arrived through the remote inbox and was not accepted; approve the rules here")
  }

  /** Pushes the working branch (after a task); false when it did not arrive. */
  push() {
    if (!(this.name && this.pushAfterTask)) return true
    const branch = this.pushBranch || this.run(["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim()
    const pushed = this.run(["push", this.name, `HEAD:refs/heads/${branch}`], 600)
    if (pushed.code !== 0) {
      this.report("pushing the branch", pushed)
      return false
    }
    this.down = false
    return true
  }
}
