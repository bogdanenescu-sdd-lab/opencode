// What the engine writes down about its work: the replay record of every attempt (run folder and ledger), the
// evidence file committed with a green task, the scope file handed to the adapter, and the report of a blocked task.
// Ported from gen-harness recorder.py.

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { RunResult } from "./adapters/base.js"
import type { Task } from "./backlog.js"
import { add, of } from "./costs.js"
import { digest, estimateTokens } from "./context.js"
import type { GateResult } from "./gates.js"
import { pyDumps } from "./pyjson.js"
import type { Engine } from "./runtime.js"
import { engineId } from "./version.js"
import { isMapping } from "./yaml.js"

export class Recorder {
  constructor(readonly eng: Engine) {}

  /**
   * Everything needed to say what ran and what it was told: adapter, version and model; hashes of the contract, the
   * identity and the effective configuration; the profile, the sandbox, the toolchain versions and the gate
   * commands; the engine itself.
   */
  replay(task: Task, contract: string, model: string): Record<string, unknown> {
    const eng = this.eng
    const commands = section(section(eng.cfg, "gates"), "commands")
    const role = section(section(eng.cfg, "roles"), task.kind)
    return {
      ...eng.adapter.describe(),
      model,
      contract_sha: digest(contract),
      ...eng.replayBase,
      identity_sha: digest(eng.identityFor(task)[1]),
      role: String(role.name ?? ""),
      engine: engineId(),
      toolchain: eng.toolchain,
      gate_commands: Object.fromEntries(task.gates.filter((gate) => gate in commands).map((gate) => [gate, commands[gate]])),
    }
  }

  /** Writes result.json and gates.txt, and adds the attempt to the ledger and to the run's totals. */
  attempt(task: Task, attempt: number, mode: string, contract: string, result: RunResult, results: GateResult[], runDir: string, model: string) {
    const eng = this.eng
    mkdirSync(runDir, { recursive: true })
    const replay = this.replay(task, contract, model)
    const usage = of(result)
    const payload = {
      task: task.id,
      attempt,
      mode,
      contract_tokens_est: estimateTokens(contract),
      replay,
      run: result,
      gates: results.map((gate) => ({ name: gate.name, ok: gate.ok, kind: gate.kind, flaky: gate.flaky, summary: gate.summary })),
    }
    writeFileSync(path.join(runDir, "result.json"), pyDumps(payload, { indent: 2 }))
    writeFileSync(
      path.join(runDir, "gates.txt"),
      results.map((gate) => `## ${gate.name}: ${gate.ok ? "PASS" : "FAIL"} (${gate.kind}) - ${gate.summary}\n${gate.detail}\n\n`).join(""),
    )
    const flaky = results.filter((gate) => gate.flaky).map((gate) => gate.name)
    const timeouts = results.filter((gate) => gate.kind === "timeout" && !gate.ok).map((gate) => gate.name)
    eng.state.log("attempt", task.id, {
      attempt,
      mode,
      contract_sha: replay.contract_sha,
      identity_sha: replay.identity_sha,
      config_sha: replay.config_sha,
      profile: replay.profile,
      sandbox: replay.sandbox,
      adapter: replay.adapter,
      adapter_version: replay.adapter_version,
      model,
      toolchain: eng.toolchain,
      gate_commands: replay.gate_commands,
      turns: result.num_turns,
      duration_s: result.duration_s,
      subtype: result.subtype,
      usage,
      gates: Object.fromEntries(results.map((gate) => [gate.name, gate.ok])),
      ...(flaky.length > 0 ? { flaky } : {}),
      ...(timeouts.length > 0 ? { timeouts } : {}),
    })
    eng.runUsage = add(eng.runUsage, usage)
    this.prune(path.dirname(runDir))
    return replay
  }

  /** Keeps the newest `runs_keep` attempt folders of a task; what a person saved aside is never touched. */
  private prune(taskRuns: string) {
    const keep = Number(this.eng.cfg.runs_keep || 0)
    if (keep <= 0 || !existsSync(taskRuns)) return
    const attempts = readdirSync(taskRuns)
      .filter((name) => name.startsWith("attempt-"))
      .map((name) => path.join(taskRuns, name))
      .filter((folder) => statSync(folder).isDirectory())
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    for (const old of attempts.slice(keep)) rmSync(old, { recursive: true, force: true })
  }

  /**
   * The record committed with a green task: how it was accepted. Returns its path relative to the checkout, or ""
   * when `evidence_dir` is empty. It holds no timestamps, so the same acceptance gives the same file.
   */
  evidence(checkout: string, task: Task, attempt: number, mode: string, results: GateResult[], replay: Record<string, unknown>, files: string[] = []) {
    const folder = String(this.eng.cfg.evidence_dir || "")
    if (!folder) return ""
    const rel = `${folder}/${task.id}.json`
    mkdirSync(path.dirname(path.join(checkout, rel)), { recursive: true })
    const record = {
      task: task.id,
      title: task.title,
      kind: task.kind,
      slice: task.slice,
      requirements: task.reqs,
      spec: task.spec,
      decisions: task.adrs,
      files: [...files].sort(),
      attempt,
      mode,
      gates: results.map((gate) => ({ name: gate.name, ok: gate.ok, summary: gate.summary, flaky: gate.flaky })),
      replay,
    }
    writeFileSync(path.join(checkout, rel), `${pyDumps(record, { indent: 2, sortKeys: true })}\n`)
    this.ledgerCopy(checkout, task.id)
    return rel
  }

  /** Where the task's part of the ledger is committed, or "" when that is switched off. */
  ledgerRel(taskId: string) {
    const folder = String(this.eng.cfg.evidence_dir || "")
    return folder && this.eng.cfg.evidence_ledger !== false ? `${folder}/${taskId}.ledger.jsonl` : ""
  }

  /**
   * The ledger lives outside git; what it holds about a green task is committed with the task, closed by the chain
   * head at that moment, so the audit trail survives the machine and a later rewrite of the ledger shows.
   */
  private ledgerCopy(checkout: string, taskId: string) {
    const rel = this.ledgerRel(taskId)
    if (!rel) return
    const ledger = this.eng.state.ledgerPath
    const all = existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter((line) => line.trim()) : []
    const mine = all.filter((line) => entryTask(line) === taskId)
    const head = all.at(-1) ?? ""
    const closing = { ledger_entries: all.length, ledger_head: head ? createHash("sha256").update(head).digest("hex").slice(0, 24) : "" }
    writeFileSync(path.join(checkout, rel), [...mine, pyDumps(closing, { sortKeys: true })].map((line) => `${line}\n`).join(""))
  }

  scope(runDir: string, task: Task) {
    const file = path.join(runDir, "scope.json")
    writeFileSync(file, pyDumps({ task: task.id, allowed: task.paths, locked: task.locked }, { indent: 2 }))
    return file
  }

  blocked(task: Task, reason: string) {
    const cfg = this.eng.cfg
    const folder = path.join(this.eng.root, String(cfg.state_dir), "blocked")
    mkdirSync(folder, { recursive: true })
    const history = this.eng.state.task(task.id).history
    const lines = Array.isArray(history) ? history.map((item) => `- ${item}`).join("\n") : ""
    writeFileSync(
      path.join(folder, `${task.id}.md`),
      `# ${task.id} - ${task.title}\n\nStatus: BLOCKED\n\n## Last failure\n\n\`\`\`\n${reason}\n\`\`\`\n\n` +
        `## Attempt history\n\n${lines}\n\nRuns: \`${cfg.runs_dir}/${task.id}/\`\n\n` +
        `To retry after fixing the spec/backlog/environment: \`sdd-harness unblock ${task.id}\`\n`,
    )
  }
}

function entryTask(line: string) {
  // A line that is not JSON belongs to no task; the chain check reports it.
  try {
    const entry = JSON.parse(line)
    return isMapping(entry) ? entry.task : undefined
  } catch {
    return undefined
  }
}

function section(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isMapping(value[key]) ? value[key] : {}
}
