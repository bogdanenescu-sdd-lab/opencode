// What a person typed after a slash command, turned into `sdd-harness` arguments. Pure: no process, no file.

import type { CommandName } from "../../shared/catalog.js"

export type Parsed =
  /** Runs and waits; the output is the reply. */
  | { readonly kind: "run"; readonly args: readonly string[]; readonly analyst?: boolean }
  /** Starts in the background (planning, a build); the output goes to the log. */
  | { readonly kind: "start"; readonly args: readonly string[]; readonly job: "plan" | "run" }
  | { readonly kind: "stop" }
  /** Starts the dashboard in the background and replies with its address, or stops it. */
  | { readonly kind: "ui"; readonly args: readonly string[] }
  | { readonly kind: "ui-stop" }
  | { readonly kind: "doctor" }
  | { readonly kind: "reply"; readonly text: string }

const STAGES = ["requirements", "specs", "backlog"]
const RUN_FLAGS = new Set(["--once", "--forever", "--dry-run", "--skip-preflight"])
const RUN_VALUED = new Set(["--task", "--max-tasks"])

/** Splits like a shell, without one: words, "double" or 'single' quoted text. */
export function words(text: string) {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? "")
}

/** `--flag value` taken out of the words; the value, and the words without them. */
function take(list: readonly string[], flag: string): [string | undefined, string[]] {
  const at = list.indexOf(flag)
  if (at < 0) return [undefined, [...list]]
  return [list[at + 1], [...list.slice(0, at), ...list.slice(at + 2)]]
}

/** `--by` and everything after it is the person's name, quoted or not; the name, and the words before it. */
function byName(list: readonly string[]): [string | undefined, string[]] {
  const at = list.indexOf("--by")
  if (at < 0) return [undefined, [...list]]
  return [list.slice(at + 1).join(" "), list.slice(0, at)]
}

export function parse(name: CommandName, text: string): Parsed {
  const typed = words(text.trim())
  if (name === "project-init" || name === "project-adopt") {
    const [pkg, withoutPackage] = take(typed, "--package")
    // No model given: the one OpenCode is configured with (the project tool asks OpenCode; HX-18).
    const [model, rest] = take(withoutPackage, "--model")
    const [stack, ...title] = rest
    if (!stack || title.length === 0)
      return { kind: "reply", text: `Usage: /${name} <stack> <name> [--package <package>] [--model <provider>/<model>]. The stacks: run /project-doctor.` }
    const named = ["--profile", stack, "--name", title.join(" "), ...(pkg ? ["--package", pkg] : []), ...(model ? ["--model", model] : [])]
    return { kind: "run", args: name === "project-init" ? ["init", ...named] : ["adopt", ".", ...named], analyst: true }
  }
  if (name === "project-plan") {
    const [stage] = typed
    if (stage === undefined) return { kind: "start", args: ["stages"], job: "plan" }
    if (!STAGES.includes(stage)) return { kind: "reply", text: `Usage: /project-plan [${STAGES.join("|")}]` }
    return { kind: "start", args: ["stage", stage], job: "plan" }
  }
  if (name === "project-run") {
    const args: string[] = []
    for (let at = 0; at < typed.length; at++) {
      const word = typed[at] ?? ""
      if (RUN_FLAGS.has(word)) args.push(word)
      else if (RUN_VALUED.has(word) && typed[at + 1]) args.push(word, typed[++at] ?? "")
      else return { kind: "reply", text: `Unknown option '${word}'. Usage: /project-run [--once] [--task <ID>] [--max-tasks <N>] [--dry-run]` }
    }
    return { kind: "start", args: ["run", ...args], job: "run" }
  }
  if (name === "project-stop") return { kind: "stop" }
  if (name === "project-unblock") {
    const [task] = typed
    return task ? { kind: "run", args: ["unblock", task] } : { kind: "reply", text: "Usage: /project-unblock <task ID>" }
  }
  if (name === "project-approve") {
    const [by, rest] = byName(typed)
    // An approval carries the name of the person who gives it, typed by that person.
    if (rest.length === 0 && by === undefined) return { kind: "run", args: ["documents"] }
    if (!by?.trim()) return { kind: "reply", text: "Type your name: /project-approve [<file> ...] --by <your name>, or /project-approve rules --by <your name>" }
    if (rest[0] === "rules") return { kind: "run", args: ["rules", "approve", "--by", by] }
    return { kind: "run", args: ["approve", ...rest, "--by", by] }
  }
  if (name === "project-signoff") {
    const [by, rest] = byName(typed)
    const [phase] = rest
    if (phase === undefined) return { kind: "run", args: ["signoff"] }
    if (!by?.trim()) return { kind: "reply", text: `Type your name: /project-signoff ${phase} --by <your name>` }
    return { kind: "run", args: ["signoff", phase, "--by", by] }
  }
  if (name === "project-doctor") return { kind: "doctor" }
  if (typed.length === 1 && typed[0] === "stop") return { kind: "ui-stop" }
  if (typed.length > 1 || (typed[0] !== undefined && typed[0] !== "--read-only")) return { kind: "reply", text: "Usage: /project-ui [--read-only] | /project-ui stop" }
  // Any free port, and no browser: the dashboard runs where OpenCode runs, which may not be where the person is.
  return { kind: "ui", args: ["ui", "--no-open", "--port", "0", ...typed] }
}
